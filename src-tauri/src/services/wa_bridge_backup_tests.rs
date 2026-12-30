//! storage_state de la copia, «Vincular de nuevo» y desvinculación, con el supervisor real.
use super::supervisor_harness::*;
use serde_json::{json, Value};
use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
    thread,
    time::Duration,
};

const STAMP: &str = "20261226T201500Z";
const ASIDE: &str = "antes-de-restaurar-20260101T000000Z";

/// Sidecar falso propio: `launch1`, `launch2`… dicen qué emite cada arranque.
const SCRIPT: &str = r#"
SCEN="$1"; shift
echo x >> "$SCEN/launches"
n=$(wc -l < "$SCEN/launches" | tr -d ' ')
printf '{"v":1,"event":"storage_state","data":%s}\n' "$(cat "$SCEN/launch$n")"
if [ -f "$SCEN/extra$n" ]; then cat "$SCEN/extra$n"; fi
if [ -f "$SCEN/die$n" ]; then sleep 1; exit 1; fi
while read -r line; do
  case "$line" in *'"cmd":"shutdown"'*) exit 0 ;; esac
done
"#;

fn start(dir: Temp) -> Rig {
    let script = dir.0.join("backup.sh");
    fs::write(&script, SCRIPT).unwrap();
    let scen = dir.0.clone();
    Rig::with_command(dir, Store::known(), move || {
        let mut command = Command::new("/bin/sh");
        command.arg(&script).arg(&scen);
        command
    })
}

fn scenario(files: &[(&str, &str)]) -> Temp {
    let dir = Temp::new();
    fs::create_dir_all(dir.0.join("data")).unwrap();
    for (name, content) in files {
        fs::write(dir.0.join(name), format!("{content}\n")).unwrap();
    }
    dir
}

fn ready_with(rig: &Rig, expected: Value) {
    wait_for("ready", || rig.status().0 == "ready");
    assert_eq!(rig.bridge.storage_status(), expected);
    assert!(rig.emitted(expected.clone()), "no llegó a la interfaz");
}

#[test]
fn backup_failed_se_publica_sin_reintento_y_retry_relanza_una_vez() {
    let rig = Rig::new("error backup_failed 0", Store::known());
    wait_for("error", || rig.status().0 == "error");
    assert_eq!(rig.status().1, "backup_failed");
    assert!(rig.emitted(json!({"phase":"error","code":"backup_failed"})));
    settle();
    assert_eq!(rig.launches(), 1, "relanzó solo");
    rig.mode("ready - 0");
    rig.bridge.storage_retry();
    rig.ready();
    assert_eq!(rig.launches(), 2);
}

/// Guarda: hoy ya se cumple con `no_space`; no debe cambiar al añadir la copia.
#[test]
fn no_space_al_copiar_tampoco_se_reintenta_solo() {
    let rig = Rig::new("error no_space 0", Store::known());
    rig.wait_status("error", "no_space");
    settle();
    assert_eq!(rig.launches(), 1);
    rig.mode("ready - 0");
    rig.bridge.storage_retry();
    rig.ready();
    assert_eq!(rig.launches(), 2);
}

#[test]
fn ready_con_restore_llega_a_la_interfaz() {
    for outcome in ["done", "failed"] {
        let state = format!(r#"{{"phase":"ready","restore":"{outcome}"}}"#);
        let rig = start(scenario(&[("launch1", &state)]));
        ready_with(&rig, json!({"phase":"ready","restore":outcome}));
    }
}

#[test]
fn un_restore_desconocido_se_descarta() {
    let rig = start(scenario(&[(
        "launch1",
        r#"{"phase":"ready","restore":"raro"}"#,
    )]));
    ready_with(&rig, json!({"phase":"ready"}));
}

#[test]
fn restore_no_se_repite_al_relanzar_sin_peticion() {
    let rig = start(scenario(&[
        ("launch1", r#"{"phase":"ready","restore":"done"}"#),
        ("launch2", r#"{"phase":"ready"}"#),
        ("die1", ""),
    ]));
    wait_for("primer ready", || {
        rig.emitted(json!({"phase":"ready","restore":"done"}))
    });
    wait_for("relanzamiento", || rig.launches() == 2);
    wait_for("segundo ready", || {
        rig.bridge.storage_status() == json!({"phase":"ready"})
    });
}

#[test]
fn la_desvinculacion_remota_no_borra_las_copias() {
    let dir = scenario(&[
        ("launch1", r#"{"phase":"ready"}"#),
        (
            "extra1",
            r#"{"v":1,"event":"state","data":{"state":"logged_out"}}"#,
        ),
    ]);
    let data = dir.0.join("data");
    put_copies(&data);
    let rig = start(dir);
    wait_for("ready", || rig.status().0 == "ready");
    thread::sleep(Duration::from_millis(500));
    assert_copies(&data);
}

fn put_copies(dir: &Path) {
    fs::create_dir_all(dir.join("copia")).unwrap();
    fs::create_dir_all(dir.join(ASIDE)).unwrap();
    for name in COPIES {
        fs::write(dir.join(name), name).unwrap();
    }
}

const COPIES: [&str; 6] = [
    "copia/chats.db",
    "copia/info.json",
    "copia/restaurar",
    "copia/restaurando.json",
    "antes-de-restaurar-20260101T000000Z/chats.db",
    "chats.db.restaurando",
];

fn assert_copies(dir: &Path) {
    for name in COPIES {
        assert_eq!(
            fs::read_to_string(dir.join(name)).ok().as_deref(),
            Some(name),
            "falta {name} en {dir:?}"
        );
    }
}

fn set_aside(rig: &Rig) -> Vec<PathBuf> {
    fs::read_dir(rig.data())
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .filter(|path| {
            let name = path.file_name().unwrap().to_string_lossy();
            name.starts_with("sin-clave-")
        })
        .collect()
}

fn assert_nothing_left(data: &Path) {
    for name in ["copia", ASIDE, "chats.db.restaurando"] {
        assert!(!data.join(name).exists(), "{name} sigue en su sitio");
    }
}

#[test]
fn vincular_de_nuevo_aparta_tambien_las_copias() {
    let rig = Rig::new("error key 0", Store::known());
    rig.wait_status("error", "key");
    let data = rig.data();
    for name in ["session.db", "chats.db"] {
        fs::write(data.join(name), name).unwrap();
    }
    put_copies(&data);
    rig.mode("ready - 0");
    wait_for("vincular de nuevo", || {
        rig.bridge.storage_start_over().is_ok()
    });
    rig.ready();
    let folders = set_aside(&rig);
    assert_eq!(folders.len(), 1);
    assert_copies(&folders[0]);
    assert_nothing_left(&data);
}

/// Cortes de «Vincular de nuevo»: parte en `.apartando-*` y parte sin mover.
#[test]
fn un_vincular_de_nuevo_cortado_se_completa_con_las_copias() {
    for bases_moved in [true, false] {
        let dir = scenario(&[("launch1", r#"{"phase":"ready"}"#)]);
        let data = dir.0.join("data");
        let pending = data.join(format!(".apartando-{STAMP}"));
        fs::create_dir_all(&pending).unwrap();
        put_copies(&data);
        fs::write(data.join("chats.db"), "chats.db").unwrap();
        if bases_moved {
            fs::rename(data.join("chats.db"), pending.join("chats.db")).unwrap();
        } else {
            fs::rename(data.join("copia"), pending.join("copia")).unwrap();
        }
        let rig = start(dir);
        wait_for("ready", || rig.status().0 == "ready");
        let done = rig.data().join(format!("sin-clave-{STAMP}"));
        assert_copies(&done);
        assert!(done.join("chats.db").exists(), "bases={bases_moved}");
        assert_nothing_left(&rig.data());
        assert!(!pending.exists());
    }
}
