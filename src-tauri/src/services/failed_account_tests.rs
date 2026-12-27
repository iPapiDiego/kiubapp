//! Adjuntos cifrados: época de cuenta, arranque, cierre de sesión y «Vincular de nuevo».
use super::encrypted_tests::{metadata, save, Temp, BODY, ID, NAME, OTHER};
use super::*;
use crate::services::attachment_crypto::AttachmentsKey;
use crate::services::failed_epochs::FailedEpochs;
use std::fs;

#[test]
fn startup_sweep_removes_leftovers_of_every_account() {
    let temp = Temp::new();
    let root = temp.0.join("failed-attachments");
    let mut stale = Vec::new();
    for _ in 0..2 {
        let dir = root
            .join(uuid::Uuid::new_v4().to_string())
            .join(format!(".open-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join(NAME), BODY).unwrap();
        stale.push(dir);
    }
    FailedEpochs::new(root).sweep_opened().unwrap();
    assert!(stale.iter().all(|d| !d.exists()));
}

#[test]
fn epochs_hand_the_key_to_current_and_later_stores() {
    let temp = Temp::new();
    let epochs = FailedEpochs::new(temp.0.join("failed-attachments"));
    let first = epochs.activate(&uuid::Uuid::new_v4().to_string()).unwrap();
    epochs.set_key(None);
    assert_eq!(
        save(&temp, &first, ID, BODY),
        Err(FailedStoreError::Storage)
    );
    let next = epochs.activate(&uuid::Uuid::new_v4().to_string()).unwrap();
    assert_eq!(save(&temp, &next, ID, BODY), Err(FailedStoreError::Storage));
    epochs.set_key(Some(AttachmentsKey::from_bytes([3; 32])));
    save(&temp, &next, ID, BODY).unwrap();
}

#[test]
fn logout_removes_records_opened_copies_and_old_leftovers() {
    let temp = Temp::new();
    let base = temp.0.join("failed-attachments");
    let epochs = std::sync::Arc::new(FailedEpochs::new(base.clone()));
    let epoch = uuid::Uuid::new_v4().to_string();
    let store = epochs.activate(&epoch).unwrap();
    save(&temp, &store, ID, BODY).unwrap();
    let opened = store.open(ID).unwrap();
    let legacy = base.join(&epoch).join(OTHER).join("file");
    fs::create_dir_all(&legacy).unwrap();
    fs::write(legacy.join(NAME), BODY).unwrap();
    epochs.purge_account(None);
    let started = std::time::Instant::now();
    while base.join(&epoch).exists() && started.elapsed() < std::time::Duration::from_secs(5) {
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    assert!(!base.join(&epoch).exists());
    drop(opened);
    assert!(!base.join(&epoch).exists());
}

#[test]
fn set_aside_moves_everything_without_deleting_or_overwriting() {
    let temp = Temp::new();
    let base = temp.0.join("failed-attachments");
    let epochs = FailedEpochs::new(base.clone());
    let aside = temp.0.join("sin-clave-1");
    fs::create_dir_all(&aside).unwrap();
    epochs.set_aside(&aside).unwrap(); // sin carpeta: nada que hacer
    let epoch = uuid::Uuid::new_v4().to_string();
    let store = epochs.activate(&epoch).unwrap();
    save(&temp, &store, ID, BODY).unwrap();
    assert!(epochs.owns(&base.join(&epoch).join(ID).join("data.enc")));
    assert!(!epochs.owns(&temp.0.join(NAME)));
    let moved = aside
        .join("failed-attachments")
        .join(&epoch)
        .join(ID)
        .join("data.enc");
    let before = fs::read(base.join(&epoch).join(ID).join("data.enc")).unwrap();
    let old = store.generation();
    epochs.set_aside(&aside).unwrap();
    assert!(!base.exists());
    assert_eq!(fs::read(&moved).unwrap(), before);
    let source = temp.0.join(NAME);
    fs::write(&source, BODY).unwrap();
    let late = store.save(old, &source, &metadata(OTHER, BODY.len() as u64), |_| {
        Some(u64::MAX)
    });
    assert_eq!(late, Err(FailedStoreError::Cancelled));
    assert!(!base.exists());
    let next = epochs.activate(&epoch).unwrap();
    save(&temp, &next, OTHER, BODY).unwrap();
    assert!(epochs.set_aside(&aside).is_err());
    assert!(base.join(&epoch).join(OTHER).exists());
    assert!(moved.exists());
}
