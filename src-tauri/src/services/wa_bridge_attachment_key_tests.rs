//! Clave derivada en el puente y «vincular de nuevo» con adjuntos fallidos, sin llavero real.
use super::supervisor_harness::{wait_for, Rig, Store, KNOWN};
use crate::services::{attachment_crypto::AttachmentsKey, failed_epochs::FailedEpochs};
use base64::{engine::general_purpose::STANDARD, Engine};
use std::{
    fs,
    path::PathBuf,
    sync::{Arc, Mutex},
};

const OTHER: &[u8; 32] = b"Clave-Sintetica-De-Prueba-999999";

fn moved_folders(rig: &Rig) -> Vec<PathBuf> {
    fs::read_dir(rig.data())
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

#[test]
fn supervisor_exposes_derived_attachments_key_and_replaces_it_after_key_error() {
    let store = Store::known();
    let rig = Rig::new("ready - 0", store.clone());
    rig.ready();
    let expected = AttachmentsKey::derive(KNOWN);
    let derived = rig.bridge.attachments_key().expect("clave derivada");
    assert_eq!(derived.as_bytes(), expected.as_bytes());

    rig.mode("error key 0");
    rig.bridge.restart_unresponsive();
    rig.wait_status("error", "key");
    *store.value.lock().unwrap() = Some(STANDARD.encode(OTHER));
    rig.mode("ready - 0");
    rig.bridge.storage_retry();
    rig.ready();
    let replaced = rig.bridge.attachments_key().expect("clave nueva");
    assert_eq!(
        replaced.as_bytes(),
        AttachmentsKey::derive(OTHER).as_bytes()
    );
}

#[test]
fn start_over_moves_failed_attachments_into_the_same_sin_clave_folder() {
    let store = Arc::new(Store {
        value: Mutex::new(None),
        ..Store::default()
    });
    *store.down.lock().unwrap() = true;
    let rig = Rig::new("ready - 0", store.clone());
    rig.wait_status("key_error", "keyring_unavailable");
    for name in ["session.db", "chats.db"] {
        fs::write(rig.data().join(name), [0xA7; 64]).unwrap();
    }
    *store.down.lock().unwrap() = false;
    rig.bridge.storage_retry();
    rig.wait_status("key_error", "key_missing");
    let root = rig.data().parent().unwrap().join("failed-attachments");
    let id = "a4d278af-4338-4c13-9861-8902f7d0f40e";
    let dir = root
        .join(id)
        .join("b1f0c3d2-1111-4222-8333-944445555666")
        .join("file");
    fs::create_dir_all(&dir).unwrap();
    fs::write(dir.join("synthetic.pdf"), b"%PDF-synthetic").unwrap();
    rig.bridge
        .set_failed_epochs(Arc::new(FailedEpochs::new(root.clone())));
    wait_for("empezar de cero", || {
        rig.bridge.storage_start_over().is_ok()
    });
    let folders = moved_folders(&rig);
    assert_eq!(folders.len(), 1);
    let moved = folders[0]
        .join("failed-attachments")
        .join(id)
        .join("b1f0c3d2-1111-4222-8333-944445555666")
        .join("file")
        .join("synthetic.pdf");
    assert_eq!(fs::read(moved).unwrap(), b"%PDF-synthetic");
    assert!(!root.exists());
    assert_eq!(fs::read(folders[0].join("session.db")).unwrap(), [0xA7; 64]);
}
