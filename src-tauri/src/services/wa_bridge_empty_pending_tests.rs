//! Un `.apartando-*` sin bases, auxiliares ni `failed-attachments` no se termina.
use super::*;
use std::{
    fs,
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

fn healthy_rig(partial_content: &[&str]) -> (Rig, PathBuf) {
    let dir = Temp::new();
    let data = dir.0.join("data");
    put(&data, &BASES);
    let partial = data.join(format!(".apartando-{STAMP}"));
    put(&partial, partial_content);
    fs::set_permissions(&partial, fs::Permissions::from_mode(0o700)).unwrap();
    (start_with_data(dir, Store::known()), partial)
}

#[test]
fn an_empty_marked_folder_is_removed_without_moving_healthy_bases() {
    let (rig, partial) = healthy_rig(&[]);
    rig.ready();
    assert_in(&rig.data(), &BASES);
    assert!(folders(&rig, "sin-clave-").is_empty());
    assert!(!partial.exists(), "la carpeta vacía debe borrarse");
    assert_eq!(rig.store.writes.load(Ordering::SeqCst), 0);
    assert_eq!(
        fs::read_to_string(rig.dir.0.join("key")).unwrap(),
        hex(KNOWN)
    );
    assert_eq!(rig.launches(), 1);
}

#[test]
fn a_marked_folder_with_only_ds_store_is_ignored() {
    let (rig, partial) = healthy_rig(&[".DS_Store"]);
    rig.ready();
    assert_in(&rig.data(), &BASES);
    assert!(folders(&rig, "sin-clave-").is_empty());
    assert_eq!(fs::read(partial.join(".DS_Store")).unwrap(), vec![0xA7; 64]);
    assert_eq!(rig.store.writes.load(Ordering::SeqCst), 0);
    assert_eq!(
        fs::read_to_string(rig.dir.0.join("key")).unwrap(),
        hex(KNOWN)
    );
    assert_eq!(rig.launches(), 1);
}

#[test]
fn a_marked_folder_with_one_base_is_still_finished() {
    let dir = Temp::new();
    let data = dir.0.join("data");
    let partial = data.join(format!(".apartando-{STAMP}"));
    put(&partial, &["chats.db"]);
    fs::set_permissions(&partial, fs::Permissions::from_mode(0o700)).unwrap();
    let store = Store::known();
    let rig = start_with_data(dir, store.clone());
    rig.ready();
    let done = data.join(format!("sin-clave-{STAMP}"));
    assert_in(&done, &["chats.db"]);
    assert!(folders(&rig, ".apartando-").is_empty());
    assert!(!data.join("chats.db").exists());
    assert_eq!(store.writes.load(Ordering::SeqCst), 0);
    assert_eq!(
        fs::read_to_string(rig.dir.0.join("key")).unwrap(),
        hex(KNOWN)
    );
}
