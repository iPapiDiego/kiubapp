//! Enganches de conversión y reintento: una conversión a la vez y apertura por época.
use super::*;
use crate::services::{attachment_crypto::AttachmentsKey, failed_epochs::FailedEpochs};
use std::{
    fs,
    sync::{mpsc, Arc},
    time::{Duration, Instant},
};

const ID: &str = "a4d278af-4338-4c13-9861-8902f7d0f40e";
const OTHER: &str = "b1f0c3d2-1111-4222-8333-944445555666";
const NAME: &str = "nombre-secreto.pdf";
const BODY: &[u8] = b"%PDF-contenido-secreto-sintetico";

fn temp() -> PathBuf {
    let dir = std::env::temp_dir().join(format!("failed-extra-{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&dir).unwrap();
    dir
}

fn metadata(id: &str) -> FailedMetadata {
    FailedMetadata {
        client_id: id.into(),
        chat_jid: "5550001111@s.whatsapp.net".into(),
        kind: "document".into(),
        name: NAME.into(),
        caption: Some("texto-secreto".into()),
        reply_to: None,
        size: BODY.len() as u64,
        created_at: 1,
        reason: "offline".into(),
        mentions: vec![],
    }
}

fn legacy(root: &Path, id: &str) {
    let dir = root.join(id);
    fs::create_dir_all(dir.join("file")).unwrap();
    fs::write(dir.join("file").join(NAME), BODY).unwrap();
    fs::write(
        dir.join("metadata.json"),
        serde_json::to_vec(&metadata(id)).unwrap(),
    )
    .unwrap();
}

#[test]
fn only_one_legacy_conversion_runs_at_a_time() {
    let temp = temp();
    let root = temp
        .join("failed-attachments")
        .join(uuid::Uuid::new_v4().to_string());
    legacy(&root, ID);
    let store = Arc::new(FailedStore::new(root.clone()));
    let (entered_tx, entered_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel::<()>();
    let worker = store.clone();
    let first = std::thread::spawn(move || {
        worker.convert_legacy_with(|step| {
            if step == "data-write" {
                entered_tx.send(()).unwrap();
                release_rx.recv().unwrap();
            }
            Ok(())
        })
    });
    entered_rx.recv_timeout(Duration::from_secs(5)).unwrap();
    let started = Instant::now();
    assert_eq!(store.convert_legacy(), Ok(()));
    assert!(started.elapsed() < Duration::from_secs(1));
    assert!(
        root.join(ID).join("metadata.json").exists(),
        "la primera sigue"
    );
    release_tx.send(()).unwrap();
    first.join().unwrap().unwrap();
    assert!(root.join(ID).join("data.enc").exists());
    assert!(root.join(ID).join("meta.enc").exists());
    assert!(!root.join(ID).join("file").exists());
    fs::remove_dir_all(temp).unwrap();
}

#[test]
fn a_step_error_stops_every_record_but_leaves_them_untouched() {
    let temp = temp();
    let root = temp
        .join("failed-attachments")
        .join(uuid::Uuid::new_v4().to_string());
    legacy(&root, ID);
    legacy(&root, OTHER);
    let store = FailedStore::new(root.clone());
    let mut calls = 0;
    let result = store.convert_legacy_with(|step| {
        calls += 1;
        assert_eq!(step, "data-write");
        Err(std::io::Error::other("corte"))
    });
    assert!(result.is_err());
    assert_eq!(calls, 1, "siguió con otro registro tras el error");
    for id in [ID, OTHER] {
        assert!(root.join(id).join("metadata.json").exists());
        assert!(root.join(id).join("file").join(NAME).exists());
        assert!(!root.join(id).join("data.enc").exists());
    }
    fs::remove_dir_all(temp).unwrap();
}

#[test]
fn active_epoch_opens_stored_records_and_knows_its_root() {
    let temp = temp();
    let root = temp.join("failed-attachments");
    let epochs = FailedEpochs::new(root.clone());
    let epoch = uuid::Uuid::new_v4().to_string();
    let store = epochs.activate(&epoch).unwrap();
    assert!(epochs.open_stored(ID).is_none());
    let source = temp.join(NAME);
    fs::write(&source, BODY).unwrap();
    store
        .save(store.generation(), &source, &metadata(ID), |_| {
            Some(u64::MAX)
        })
        .unwrap();
    let opened = epochs.open_stored(ID).unwrap();
    assert_eq!(fs::read(opened.path()).unwrap(), BODY);
    assert!(epochs.owns(opened.path()));
    assert!(epochs.owns(&root.join(&epoch).join(ID).join("data.enc")));
    assert!(epochs.owns(&root.join(&epoch).join(ID).join("file").join(NAME)));
    assert!(!epochs.owns(&source));
    assert!(!epochs.owns(&temp.join("other")));
    let dir = opened.path().parent().unwrap().to_path_buf();
    drop(opened);
    assert!(!dir.exists());

    // Una clave distinta sustituye a la anterior en los almacenes futuros.
    let next = FailedEpochs::new(root);
    let epoch_next = uuid::Uuid::new_v4().to_string();
    next.set_key(Some(AttachmentsKey::from_bytes([3; 32])));
    let store = next.activate(&epoch_next).unwrap();
    store
        .save(store.generation(), &source, &metadata(OTHER), |_| {
            Some(u64::MAX)
        })
        .unwrap();
    next.set_key(Some(AttachmentsKey::from_bytes([4; 32])));
    assert!(next.open_stored(OTHER).is_none());
    next.set_key(Some(AttachmentsKey::from_bytes([3; 32])));
    assert_eq!(
        fs::read(next.open_stored(OTHER).unwrap().path()).unwrap(),
        BODY
    );
    fs::remove_dir_all(temp).unwrap();
}
