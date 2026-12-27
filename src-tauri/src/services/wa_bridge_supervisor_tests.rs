//! Huecos del supervisor real: eventos, errores, reintento, llavero y sidecar de verdad.
use super::*;
use serde_json::json;
use std::{
    path::Path,
    process::{Command, Stdio},
};

#[test]
fn sidecar_storage_state_becomes_wa_storage() {
    let rig = Rig::new("ready - 0", Store::known());
    rig.ready();
    assert!(rig.emitted(json!({"phase":"migrating"})));
    let hex: String = KNOWN.iter().map(|b| format!("{b:02x}")).collect();
    assert_eq!(std::fs::read_to_string(rig.dir.0.join("key")).unwrap(), hex);
}

#[test]
fn actionable_errors_do_not_relaunch_and_retry_wakes() {
    for code in ["key", "no_space", "corrupt", "conflict"] {
        let rig = Rig::new(&format!("error {code} 0"), Store::known());
        rig.wait_status("error", code);
        assert!(rig.emitted(json!({"phase":"error", "code": code})));
        settle();
        assert_eq!(rig.launches(), 1, "{code} relanzó solo");
        rig.mode("ready - 0");
        rig.bridge.storage_retry();
        rig.ready();
        assert_eq!(rig.launches(), 2, "{code}");
    }
}

#[test]
fn busy_and_other_relaunch_alone_and_read_the_key_once() {
    for code in ["busy", "other"] {
        let rig = Rig::new(&format!("error {code} 0"), Store::known());
        wait_for("dos arranques", || rig.launches() >= 2);
        rig.mode("ready - 0");
        rig.ready();
        assert_eq!(rig.store.reads.load(Ordering::SeqCst), 1, "{code}");
    }
}

#[test]
fn keyring_down_starts_nothing_and_recovers_on_retry() {
    let store = Store::known();
    *store.down.lock().unwrap() = true;
    let rig = Rig::new("ready - 0", store.clone());
    rig.wait_status("key_error", "keyring_unavailable");
    assert!(rig.emitted(json!({"phase":"key_error", "code":"keyring_unavailable"})));
    settle();
    assert_eq!(rig.launches(), 0);
    assert_eq!(store.reads.load(Ordering::SeqCst), 1, "no reintenta solo");
    *store.down.lock().unwrap() = false;
    rig.bridge.storage_retry();
    rig.ready();
    assert_eq!(rig.launches(), 1);
    assert_eq!(store.writes.load(Ordering::SeqCst), 0);
}

/// Compila el sidecar real en `out`; `false` si no hay Go.
fn build_sidecar(out: &Path) -> bool {
    if Command::new("go").arg("version").output().is_err() {
        eprintln!("AVISO: Go no está instalado; se omite la prueba con el sidecar real");
        return false;
    }
    let status = Command::new("go")
        .args(["build", "-o"])
        .arg(out)
        .arg(".")
        .env("CGO_ENABLED", "0")
        .current_dir(Path::new(env!("CARGO_MANIFEST_DIR")).join("../sidecar"))
        .stdin(Stdio::null())
        .status()
        .unwrap();
    assert!(status.success(), "go build del sidecar falló");
    true
}

#[test]
fn the_real_sidecar_starts_from_rust_with_the_key_on_the_pipe() {
    let dir = Temp::new();
    let binary = dir.0.join("wa-sidecar");
    if !build_sidecar(&binary) {
        return;
    }
    std::fs::create_dir_all(dir.0.join("data")).unwrap();
    let home = dir.0.clone();
    let mut rig = Rig::with_command(dir, Store::known(), move || {
        let mut command = Command::new(&binary);
        command.env_clear().env("HOME", &home).env("TMPDIR", &home);
        command
    });
    rig.ready();
    wait_for("respuesta a status", || {
        rig.bridge.request("status", json!({})).is_ok()
    });
    for name in ["session.db", "chats.db"] {
        let bytes = std::fs::read(rig.data().join(name)).unwrap();
        assert!(!bytes.is_empty());
        assert!(!bytes.starts_with(b"SQLite format 3"), "{name} en claro");
    }
    rig.bridge.shutdown();
    rig.join();
}
