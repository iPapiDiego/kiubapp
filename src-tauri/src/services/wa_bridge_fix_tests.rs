//! Correcciones: M2 (cierre en curso), M3 (empezar de cero), N1, N2 y N3.
use super::*;
use crate::services::wa_bridge::response_limit;
use serde_json::json;

#[test]
fn m2_logout_waits_up_to_sixty_seconds() {
    assert_eq!(response_limit("logout"), Duration::from_secs(60));
    assert_eq!(response_limit("status"), Duration::from_secs(1));
    assert_eq!(response_limit("chat_info"), Duration::from_secs(30));
}

/// Cierre de sesión de `seconds` segundos mientras se intenta `interrupt`.
fn logout_survives(seconds: u64, interrupt: impl FnOnce(&WaBridge)) {
    let rig = Rig::new(&format!("ready - {seconds}"), Store::known());
    rig.ready();
    let bridge = rig.bridge.clone();
    let logout = thread::spawn(move || bridge.request("logout", json!({})));
    wait_for("cierre en curso", || rig.marker("logout_started"));
    interrupt(&rig.bridge);
    let result = logout.join().unwrap();
    assert!(
        rig.marker("logout_done"),
        "se mató el sidecar a mitad del cierre"
    );
    assert!(result.is_ok(), "el cierre no respondió bien");
}

#[test]
fn m2_restart_unresponsive_does_not_kill_a_logout_in_flight() {
    logout_survives(3, |bridge| bridge.restart_unresponsive());
}

#[test]
fn m2_closing_the_app_does_not_kill_a_logout_in_flight() {
    logout_survives(8, |bridge| bridge.shutdown());
}

#[test]
fn n1_the_key_is_reread_only_after_key_or_keyring_errors() {
    for (code, reads) in [("no_space", 1), ("corrupt", 1), ("conflict", 1), ("key", 2)] {
        let rig = Rig::new(&format!("error {code} 0"), Store::known());
        rig.wait_status("error", code);
        rig.mode("ready - 0");
        rig.bridge.storage_retry();
        rig.ready();
        assert_eq!(rig.store.reads.load(Ordering::SeqCst), reads, "{code}");
    }
}

#[test]
fn n2_a_retry_asked_before_the_error_does_not_count() {
    let rig = Rig::new("error no_space 1", Store::known());
    wait_for("primer arranque", || rig.launches() == 1);
    rig.bridge.storage_retry();
    rig.bridge.storage_retry();
    rig.wait_status("error", "no_space");
    settle();
    settle();
    assert_eq!(rig.launches(), 1, "un reintento antiguo relanzó el sidecar");
    rig.bridge.storage_retry();
    wait_for("reintento posterior", || rig.launches() == 2);
}

#[test]
fn n3_closing_while_the_keyring_is_blocked_launches_nothing() {
    let store = Store::known();
    *store.blocked.lock().unwrap() = true;
    let mut rig = Rig::new("ready - 0", store.clone());
    wait_for("lectura del llavero", || {
        store.reads.load(Ordering::SeqCst) == 1
    });
    rig.bridge.shutdown_without_request();
    *store.blocked.lock().unwrap() = false;
    store.unblocked.notify_all();
    rig.join();
    assert_eq!(rig.commands.load(Ordering::SeqCst), 0, "lanzó al cerrar");
    assert_eq!(rig.launches(), 0);
}

/// El error se publica antes de que el proceso termine de salir: se admite un instante.
fn start_over(rig: &Rig) {
    wait_for("empezar de cero", || {
        rig.bridge.storage_start_over().is_ok()
    });
}

fn encrypted_bases(rig: &Rig) {
    for name in ["session.db", "chats.db", "chats.db-wal"] {
        std::fs::write(rig.data().join(name), [0xA7; 64]).unwrap();
    }
}

fn set_aside(rig: &Rig) -> Vec<PathBuf> {
    std::fs::read_dir(rig.data())
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .filter(|path| {
            path.file_name()
                .unwrap()
                .to_string_lossy()
                .starts_with("sin-clave-")
        })
        .collect()
}

fn assert_moved(rig: &Rig) {
    let folders = set_aside(rig);
    assert_eq!(folders.len(), 1);
    for name in ["session.db", "chats.db", "chats.db-wal"] {
        assert_eq!(std::fs::read(folders[0].join(name)).unwrap(), [0xA7; 64]);
        assert!(!rig.data().join(name).exists(), "{name} sigue en su sitio");
    }
}

#[test]
fn m3_key_missing_starts_over_with_a_new_key() {
    // Llavero sin entrada y bases cifradas en la carpeta: la clave se perdió.
    let store = Arc::new(Store::default());
    *store.down.lock().unwrap() = true;
    let rig = Rig::new("ready - 0", store.clone());
    rig.wait_status("key_error", "keyring_unavailable");
    encrypted_bases(&rig);
    *store.down.lock().unwrap() = false;
    rig.bridge.storage_retry();
    rig.wait_status("key_error", "key_missing");
    start_over(&rig);
    rig.ready();
    assert_eq!(store.writes.load(Ordering::SeqCst), 1);
    assert_moved(&rig);
}

#[test]
fn m3_key_invalid_replaces_the_stored_value() {
    let store = Arc::new(Store::default());
    *store.value.lock().unwrap() = Some("basura".into());
    let rig = Rig::new("ready - 0", store.clone());
    rig.wait_status("key_error", "key_invalid");
    encrypted_bases(&rig);
    start_over(&rig);
    rig.ready();
    let value = store.value.lock().unwrap().clone().unwrap();
    assert_eq!(STANDARD.decode(value).unwrap().len(), 32);
    assert_moved(&rig);
}

#[test]
fn m3_key_error_keeps_the_keyring_value() {
    let store = Store::known();
    let rig = Rig::new("error key 0", store.clone());
    rig.wait_status("error", "key");
    encrypted_bases(&rig);
    rig.mode("ready - 0");
    start_over(&rig);
    rig.ready();
    assert_eq!(store.writes.load(Ordering::SeqCst), 0);
    assert_eq!(*store.value.lock().unwrap(), Some(STANDARD.encode(KNOWN)));
    assert_moved(&rig);
}

#[test]
fn m3_start_over_is_refused_for_other_states() {
    for mode in [
        "ready - 0",
        "error no_space 0",
        "error corrupt 0",
        "error conflict 0",
    ] {
        let rig = Rig::new(mode, Store::known());
        if let Some(code) = mode.split(' ').nth(1).filter(|c| *c != "-") {
            rig.wait_status("error", code);
        } else {
            rig.ready();
        }
        encrypted_bases(&rig);
        assert!(rig.bridge.storage_start_over().is_err(), "{mode}");
        assert!(set_aside(&rig).is_empty(), "{mode}");
        assert!(rig.data().join("chats.db").exists(), "{mode}");
    }
}
