use super::*;
use std::fs;

fn fixture() -> (std::path::PathBuf, FailedMetadata) {
    let root = std::env::temp_dir().join(format!("failed-attachments-{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&root).unwrap();
    let metadata = FailedMetadata {
        client_id: "a4d278af-4338-4c13-9861-8902f7d0f40e".into(),
        chat_jid: "123@s.whatsapp.net".into(),
        kind: "document".into(),
        name: "synthetic.pdf".into(),
        caption: None,
        reply_to: None,
        size: 14,
        created_at: 1,
        reason: "offline".into(),
        mentions: vec![],
    };
    (root, metadata)
}

#[test]
fn persists_private_copy_and_deletes_it_without_the_original() {
    let (root, metadata) = fixture();
    let source = root.join("synthetic.pdf");
    fs::write(&source, b"%PDF-synthetic").unwrap();
    let store = FailedStore::new(root.join("saved"));
    let generation = store.generation();
    store
        .save(generation, &source, &metadata, |_| {
            Some(4 * 1024 * 1024 * 1024)
        })
        .unwrap();
    fs::remove_file(&source).unwrap();
    let records = store.list(|_, _| true).unwrap();
    assert_eq!(records.len(), 1);
    assert_eq!(records[0].path.file_name().unwrap(), "data.enc");
    assert_eq!(records[0].metadata.name, "synthetic.pdf");
    assert_ne!(fs::read(&records[0].path).unwrap(), b"%PDF-synthetic");
    assert_eq!(
        fs::read(store.open(&metadata.client_id).unwrap().path()).unwrap(),
        b"%PDF-synthetic"
    );
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(
            fs::metadata(records[0].path.parent().unwrap())
                .unwrap()
                .permissions()
                .mode()
                & 0o777,
            0o700
        );
        assert_eq!(
            fs::metadata(&records[0].path).unwrap().permissions().mode() & 0o777,
            0o600
        );
    }
    store.remove(&metadata.client_id).unwrap();
    assert!(store.list(|_, _| true).unwrap().is_empty());
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn purge_invalidates_old_generation_and_cleanup_removes_incomplete_copies() {
    let (root, metadata) = fixture();
    let source = root.join("synthetic.pdf");
    fs::write(&source, b"%PDF-synthetic").unwrap();
    let store = FailedStore::new(root.join("saved"));
    let old = store.generation();
    store.purge().unwrap();
    assert_eq!(
        store.save(old, &source, &metadata, |_| Some(u64::MAX)),
        Err(FailedStoreError::Cancelled)
    );
    fs::create_dir_all(root.join("saved/.pending-interrupted")).unwrap();
    store.cleanup().unwrap();
    assert!(!root.join("saved/.pending-interrupted").exists());
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn refuses_low_space_and_untrusted_symlink() {
    let (root, metadata) = fixture();
    let source = root.join("synthetic.pdf");
    fs::write(&source, b"%PDF-synthetic").unwrap();
    let store = FailedStore::new(root.join("saved"));
    assert_eq!(
        store.save(store.generation(), &source, &metadata, |_| Some(
            1024 * 1024 * 1024
        )),
        Err(FailedStoreError::Limit)
    );
    #[cfg(unix)]
    {
        use std::os::unix::fs::symlink;
        fs::create_dir_all(root.join("saved")).unwrap();
        symlink(&root, root.join("saved").join(&metadata.client_id)).unwrap();
        assert!(store.list(|_, _| true).unwrap().is_empty());
    }
    fs::remove_dir_all(root).unwrap();
}

/// En Fedora Silverblue `/home` es un enlace a `/var/home`; y el original que
/// elige la persona puede ser un enlace.
#[cfg(unix)]
#[test]
fn links_above_our_folders_or_in_the_original_are_fine() {
    use std::os::unix::fs::symlink;
    let (root, metadata) = fixture();
    fs::create_dir_all(root.join("real")).unwrap();
    symlink(root.join("real"), root.join("home")).unwrap();
    let original = root.join("synthetic.pdf");
    fs::write(&original, b"%PDF-synthetic").unwrap();
    let link = root.join("link.pdf");
    symlink(&original, &link).unwrap();
    let store = FailedStore::new(root.join("home/data/failed/epoch"));
    store
        .save(store.generation(), &link, &metadata, |_| Some(u64::MAX))
        .unwrap();
    assert_eq!(store.list(|_, _| true).unwrap().len(), 1);

    // Nuestra propia carpeta no puede ser un enlace.
    fs::create_dir_all(root.join("elsewhere")).unwrap();
    symlink(root.join("elsewhere"), root.join("linked-store")).unwrap();
    let store = FailedStore::new(root.join("linked-store/epoch"));
    assert_eq!(
        store.save(store.generation(), &original, &metadata, |_| Some(u64::MAX)),
        Err(FailedStoreError::Invalid)
    );
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn copy_in_progress_cannot_recreate_storage_after_logout() {
    use std::sync::{mpsc, Arc};
    let (root, metadata) = fixture();
    let source = root.join("synthetic.pdf");
    fs::write(&source, b"%PDF-synthetic").unwrap();
    let store = Arc::new(FailedStore::new(root.join("saved")));
    let generation = store.generation();
    let (ready_tx, ready_rx) = mpsc::channel();
    let (go_tx, go_rx) = mpsc::channel();
    let worker = store.clone();
    let join = std::thread::spawn(move || {
        worker.save_with(
            generation,
            &source,
            &metadata,
            |_| Some(u64::MAX),
            |input, output| {
                ready_tx.send(()).unwrap();
                go_rx.recv().unwrap();
                std::io::copy(input, output)
            },
            || true,
        )
    });
    ready_rx.recv().unwrap();
    store.purge().unwrap();
    go_tx.send(()).unwrap();
    assert!(join.join().unwrap().is_err());
    assert!(!root.join("saved").exists());
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn tampered_metadata_is_never_listed() {
    let (root, metadata) = fixture();
    let source = root.join("synthetic.pdf");
    fs::write(&source, b"%PDF-synthetic").unwrap();
    let store = FailedStore::new(root.join("saved"));
    store
        .save(store.generation(), &source, &metadata, |_| Some(u64::MAX))
        .unwrap();
    let manifest = root
        .join("saved")
        .join(&metadata.client_id)
        .join("metadata.json");
    let good = serde_json::to_value(&metadata).unwrap();
    for (field, value) in [
        ("name", serde_json::json!("../../synthetic.pdf")),
        ("name", serde_json::json!("/etc/synthetic.pdf")),
        (
            "client_id",
            serde_json::json!(uuid::Uuid::new_v4().to_string()),
        ),
        ("chat_jid", serde_json::json!("not a chat")),
        ("size", serde_json::json!(13)),
        ("path", serde_json::json!("/etc/passwd")),
    ] {
        let mut bad = good.clone();
        bad[field] = value;
        fs::write(&manifest, serde_json::to_vec(&bad).unwrap()).unwrap();
        assert!(store.list(|_, _| true).unwrap().is_empty(), "{field}");
    }
    fs::write(&manifest, serde_json::to_vec(&good).unwrap()).unwrap();
    assert!(store.list(|_, _| false).unwrap().is_empty());
    assert_eq!(store.list(|_, _| true).unwrap().len(), 1);
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn refuses_a_fifty_first_file_without_deleting_existing_items() {
    let (root, mut metadata) = fixture();
    let source = root.join("synthetic.pdf");
    fs::write(&source, b"%PDF-synthetic").unwrap();
    let store = FailedStore::new(root.join("saved"));
    for _ in 0..50 {
        metadata.client_id = uuid::Uuid::new_v4().to_string();
        store
            .save(store.generation(), &source, &metadata, |_| Some(u64::MAX))
            .unwrap();
    }
    metadata.client_id = uuid::Uuid::new_v4().to_string();
    assert_eq!(
        store.save(store.generation(), &source, &metadata, |_| Some(u64::MAX)),
        Err(FailedStoreError::Limit)
    );
    assert_eq!(store.list(|_, _| true).unwrap().len(), 50);
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn changed_account_epoch_prevents_publication() {
    let (root, metadata) = fixture();
    let source = root.join("synthetic.pdf");
    fs::write(&source, b"%PDF-synthetic").unwrap();
    let store = FailedStore::new(root.join("saved"));
    assert_eq!(
        store.save_checked(
            store.generation(),
            &source,
            &metadata,
            |_| Some(u64::MAX),
            || false
        ),
        Err(FailedStoreError::Cancelled)
    );
    assert!(store.list(|_, _| true).unwrap().is_empty());
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn validates_and_preserves_caption_mentions() {
    let (root, mut metadata) = fixture();
    let source = root.join("synthetic.pdf");
    fs::write(&source, b"%PDF-synthetic").unwrap();
    metadata.mentions = vec!["12345@s.whatsapp.net".into()];
    let store = FailedStore::new(root.join("saved"));
    assert_eq!(
        store.save(store.generation(), &source, &metadata, |_| Some(u64::MAX)),
        Err(FailedStoreError::Invalid)
    );
    metadata.chat_jid = "123@g.us".into();
    store
        .save(store.generation(), &source, &metadata, |_| Some(u64::MAX))
        .unwrap();
    assert_eq!(
        store.list(|_, _| true).unwrap()[0].metadata.mentions,
        metadata.mentions
    );
    fs::remove_dir_all(root).unwrap();
}
