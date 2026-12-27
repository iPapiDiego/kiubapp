//! m1 (releer el llavero antes de apartar), m2 (apartado que se termina aunque
//! se corte) y m4 (muerte durante la migración) sobre el supervisor real.
use super::*;
use serde_json::json;
use std::{
    fs, io,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
    process::Command,
};

const STAMP: &str = "20261226T201500Z";
const BASES: [&str; 3] = ["session.db", "chats.db", "chats.db-wal"];

fn put(dir: &Path, names: &[&str]) {
    fs::create_dir_all(dir).unwrap();
    for name in names {
        fs::write(dir.join(name), [0xA7; 64]).unwrap();
    }
}

fn assert_in(dir: &Path, names: &[&str]) {
    for name in names {
        assert_eq!(
            fs::read(dir.join(name)).ok(),
            Some(vec![0xA7; 64]),
            "{name} no está en {dir:?}"
        );
    }
}

fn folders(rig: &Rig, prefix: &str) -> Vec<PathBuf> {
    fs::read_dir(rig.data())
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .filter(|path| {
            path.file_name()
                .unwrap()
                .to_string_lossy()
                .starts_with(prefix)
        })
        .collect()
}

fn hex(key: &[u8]) -> String {
    key.iter().map(|b| format!("{b:02x}")).collect()
}

// --- m1 ---

/// Supervisor parado en key_missing con bases cifradas en la carpeta.
fn waiting_key_missing() -> (Rig, Arc<Store>) {
    let store = Arc::new(Store::default());
    *store.down.lock().unwrap() = true;
    let rig = Rig::new("ready - 0", store.clone());
    rig.wait_status("key_error", "keyring_unavailable");
    put(&rig.data(), &BASES);
    *store.down.lock().unwrap() = false;
    rig.bridge.storage_retry();
    rig.wait_status("key_error", "key_missing");
    (rig, store)
}

fn assert_retried_without_touching(rig: &Rig, store: &Store) {
    assert!(
        rig.bridge.storage_start_over().is_ok(),
        "debe solo reintentar"
    );
    rig.ready();
    assert_eq!(store.writes.load(Ordering::SeqCst), 0, "pisó la clave");
    assert_eq!(*store.value.lock().unwrap(), Some(STANDARD.encode(KNOWN)));
    assert!(folders(rig, "sin-clave-").is_empty(), "apartó las bases");
    assert!(folders(rig, ".apartando-").is_empty(), "apartó las bases");
    assert_in(&rig.data(), &BASES);
    assert_eq!(
        fs::read_to_string(rig.dir.0.join("key")).unwrap(),
        hex(KNOWN)
    );
}

#[test]
fn m1_a_key_restored_after_key_missing_is_not_overwritten() {
    let (rig, store) = waiting_key_missing();
    *store.value.lock().unwrap() = Some(STANDARD.encode(KNOWN));
    assert_retried_without_touching(&rig, &store);
}

#[test]
fn m1_a_key_restored_after_key_invalid_is_not_overwritten() {
    let store = Arc::new(Store::default());
    *store.value.lock().unwrap() = Some("basura".into());
    let rig = Rig::new("ready - 0", store.clone());
    rig.wait_status("key_error", "key_invalid");
    put(&rig.data(), &BASES);
    *store.value.lock().unwrap() = Some(STANDARD.encode(KNOWN));
    assert_retried_without_touching(&rig, &store);
}

#[test]
fn m1_a_silent_keyring_refuses_start_over_and_touches_nothing() {
    let (rig, store) = waiting_key_missing();
    *store.down.lock().unwrap() = true;
    assert!(rig.bridge.storage_start_over().is_err());
    assert_eq!(store.writes.load(Ordering::SeqCst), 0);
    assert!(folders(&rig, "sin-clave-").is_empty());
    assert!(folders(&rig, ".apartando-").is_empty());
    assert_in(&rig.data(), &BASES);
    assert_eq!(rig.launches(), 0);
}

// --- m2 ---

/// Deja en disco un apartado cortado antes de arrancar el supervisor.
fn cut_set_aside(store: Arc<Store>, moved: &[&str], pending: &[&str]) -> Rig {
    let dir = Temp::new();
    let data = dir.0.join("data");
    put(&data, pending);
    let partial = data.join(format!(".apartando-{STAMP}"));
    put(&partial, moved);
    fs::set_permissions(&partial, fs::Permissions::from_mode(0o700)).unwrap();
    start_with_data(dir, store)
}

fn start_with_data(dir: Temp, store: Arc<Store>) -> Rig {
    let script = dir.0.join("fake.sh");
    fs::write(&script, FAKE).unwrap();
    fs::write(dir.0.join("mode"), "ready - 0\n").unwrap();
    let scen = dir.0.clone();
    Rig::with_command(dir, store, move || {
        let mut command = Command::new("/bin/sh");
        command.arg(&script).arg(&scen);
        command
    })
}

fn assert_finished(rig: &Rig, names: &[&str]) {
    let done = rig.data().join(format!("sin-clave-{STAMP}"));
    assert!(folders(rig, ".apartando-").is_empty(), "sigue incompleta");
    assert_in(&done, names);
    for name in names {
        assert!(!rig.data().join(name).exists(), "{name} sigue en su sitio");
    }
}

#[test]
fn m2_an_interrupted_set_aside_is_finished_before_reading_the_key() {
    let store = Arc::new(Store {
        blocked: Mutex::new(true),
        ..Store::default()
    });
    let pending = ["chats.db.plain", "session.db", "session.db-wal"];
    let rig = cut_set_aside(store.clone(), &["chats.db"], &pending);
    wait_for("lectura del llavero", || {
        store.reads.load(Ordering::SeqCst) >= 1
    });
    let all = ["chats.db", "chats.db.plain", "session.db", "session.db-wal"];
    assert_finished(&rig, &all);
    *store.blocked.lock().unwrap() = false;
    store.unblocked.notify_all();
    rig.ready();
    assert_eq!(store.writes.load(Ordering::SeqCst), 1);
}

/// El corte dejó las dos bases movidas y sus WAL en la carpeta de datos.
#[test]
fn m2_orphan_auxiliaries_are_moved_before_any_new_base_or_key() {
    let store = Arc::new(Store::default());
    let pending = ["chats.db-wal", "session.db-wal", "session.db-shm"];
    let rig = cut_set_aside(store.clone(), &["chats.db", "session.db"], &pending);
    rig.ready();
    assert_finished(
        &rig,
        &[
            "chats.db",
            "chats.db-wal",
            "session.db",
            "session.db-shm",
            "session.db-wal",
        ],
    );
    assert_eq!(store.writes.load(Ordering::SeqCst), 1);
}

#[test]
fn m2_a_set_aside_cut_before_the_final_rename_keeps_the_known_key() {
    let store = Store::known();
    let rig = cut_set_aside(store.clone(), &["chats.db", "session.db"], &[]);
    rig.ready();
    assert_finished(&rig, &["chats.db", "session.db"]);
    assert_eq!(store.writes.load(Ordering::SeqCst), 0);
}

#[test]
fn m2_while_it_cannot_be_finished_nothing_is_created() {
    let dir = Temp::new();
    let data = dir.0.join("data");
    put(&data, &["session.db"]);
    let partial = data.join(format!(".apartando-{STAMP}"));
    put(&partial, &["chats.db"]);
    fs::set_permissions(&partial, fs::Permissions::from_mode(0o500)).unwrap();
    let store = Arc::new(Store::default());
    let rig = start_with_data(dir, store.clone());
    // Se restauran los permisos aunque falle una aserción, para poder limpiar.
    let checks = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        wait_for("estado other", || rig.status().1 == "other");
        settle();
        assert_eq!(rig.launches(), 0, "lanzó con el apartado a medias");
        assert_eq!(store.writes.load(Ordering::SeqCst), 0, "creó una clave");
        assert!(!data.join("chats.db").exists(), "creó una base");
        assert_in(&data, &["session.db"]);
        assert_in(&partial, &["chats.db"]);
    }));
    let _ = fs::set_permissions(&partial, fs::Permissions::from_mode(0o700));
    if let Err(panic) = checks {
        std::panic::resume_unwind(panic);
    }
    rig.ready();
    assert_finished(&rig, &["chats.db", "session.db"]);
}

/// El apartado real usa la carpeta marcada; un fallo normal lo devuelve todo.
#[test]
fn m2_start_over_moves_into_the_marked_folder_and_rolls_back_on_error() {
    let rig = Rig::new("error key 0", Store::known());
    rig.wait_status("error", "key");
    wait_for("sidecar detenido", || !*rig.bridge.active.lock().unwrap());
    put(&rig.data(), &BASES);

    let mut calls = 0;
    let failed = rig.bridge.start_over_using(&mut |from, to| {
        calls += 1;
        if calls == 2 {
            return Err(io::Error::other("fallo sintetico"));
        }
        fs::rename(from, to)
    });
    assert!(failed.is_err());
    assert_in(&rig.data(), &BASES);
    assert!(folders(&rig, "sin-clave-").is_empty());
    assert!(folders(&rig, ".apartando-").is_empty());

    rig.mode("ready - 0");
    let mut targets = Vec::new();
    rig.bridge
        .start_over_using(&mut |from, to| {
            if from.is_file() {
                targets.push(to.parent().unwrap().to_path_buf());
            }
            fs::rename(from, to)
        })
        .expect("start_over");
    assert_eq!(targets.len(), BASES.len());
    for target in targets {
        let name = target.file_name().unwrap().to_string_lossy().into_owned();
        assert!(name.starts_with(".apartando-"), "movió a {name}");
    }
    rig.ready();
    let done = folders(&rig, "sin-clave-");
    assert_eq!(done.len(), 1);
    assert_in(&done[0], &BASES);
    assert!(folders(&rig, ".apartando-").is_empty());
}

// --- m4 ---

/// Proceso que saluda con migrating y después hace `end`.
fn migrating_then(end: &'static str) -> Rig {
    let dir = Temp::new();
    let script = dir.0.join("muere.sh");
    let body = format!(
        "echo x >> \"$1/launches\"\n\
         printf '{{\"v\":1,\"event\":\"storage_state\",\"data\":{{\"phase\":\"migrating\"}}}}\\n'\n\
         sleep 0.1\n{end}\n"
    );
    fs::write(&script, body).unwrap();
    let scen = dir.0.clone();
    Rig::with_command(dir, Store::known(), move || {
        let mut command = Command::new("/bin/sh");
        command.arg(&script).arg(&scen);
        command
    })
}

fn other() -> serde_json::Value {
    json!({"phase":"error", "code":"other"})
}

#[test]
fn m4_dying_after_migrating_publishes_other_and_retries_with_backoff() {
    for end in ["exit 1", "exit 0", "kill -9 $$"] {
        let rig = migrating_then(end);
        wait_for(&format!("other tras {end}"), || rig.emitted(other()));
        wait_for("tres arranques", || rig.launches() >= 3);
        thread::sleep(Duration::from_millis(1000));
        assert_eq!(rig.launches(), 3, "{end}: la espera no crece");
    }
}

#[test]
fn m4_an_error_after_migrating_is_not_replaced_by_other() {
    let rig = migrating_then(
        "printf '{\"v\":1,\"event\":\"storage_state\",\"data\":{\"phase\":\"error\",\"code\":\"no_space\"}}\\n'\nexit 1",
    );
    rig.wait_status("error", "no_space");
    settle();
    assert_eq!(rig.status().1, "no_space");
    assert!(!rig.emitted(other()));
}

#[test]
fn m4_dying_after_ready_does_not_publish_other() {
    let rig = migrating_then(
        "printf '{\"v\":1,\"event\":\"storage_state\",\"data\":{\"phase\":\"ready\"}}\\n'\nsleep 0.1\nexit 1",
    );
    wait_for("dos arranques", || rig.launches() >= 2);
    assert!(!rig.emitted(other()));
}
