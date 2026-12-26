use super::*;
use std::fs;

#[test]
fn epoch_switch_hides_old_account_and_unavailable_does_not_erase() {
    let root = std::env::temp_dir().join(format!("failed-epochs-{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&root).unwrap();
    let epochs = FailedEpochs::new(root.clone());
    let old = uuid::Uuid::new_v4().to_string();
    let next = uuid::Uuid::new_v4().to_string();
    let _ = epochs.activate(&old).unwrap();
    fs::create_dir_all(root.join(&old)).unwrap();
    fs::write(root.join(&old).join("private"), b"synthetic").unwrap();
    assert!(epochs.activate("bad").is_none());
    assert!(root.join(&old).exists());
    let new_store = epochs.activate(&next).unwrap();
    assert!(new_store.list(|_, _| true).unwrap().is_empty());
    epochs.cleanup_other_epochs(&next).unwrap();
    assert!(!root.join(&old).exists());
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn confirmed_logout_removes_every_account_even_without_an_active_one() {
    let root = std::env::temp_dir().join(format!("failed-epochs-{}", uuid::Uuid::new_v4()));
    let old = root.join(uuid::Uuid::new_v4().to_string());
    fs::create_dir_all(&old).unwrap();
    fs::write(old.join("private"), b"synthetic").unwrap();
    // Recién arrancada: nadie ha pedido todavía la época.
    let epochs = FailedEpochs::new(root.clone());
    epochs.purge_retired().unwrap();
    assert!(!old.exists());

    let active = uuid::Uuid::new_v4().to_string();
    let _ = epochs.activate(&active).unwrap();
    fs::create_dir_all(root.join(&active)).unwrap();
    epochs.purge_retired().unwrap();
    assert!(root.join(&active).exists(), "una cuenta nueva no se toca");
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn exit_does_not_wait_forever_for_a_stuck_copy() {
    let epochs = FailedEpochs::new(std::env::temp_dir().join("unused-failed-epochs"));
    assert!(epochs.start_copy());
    let started = std::time::Instant::now();
    epochs.wait_for_copies(std::time::Duration::from_millis(50));
    assert!(started.elapsed() < std::time::Duration::from_secs(1));
}

#[test]
fn account_reset_and_discard_invalidate_copy_tokens() {
    let root = std::env::temp_dir().join(format!("failed-epochs-{}", uuid::Uuid::new_v4()));
    let epochs = FailedEpochs::new(root);
    let id = uuid::Uuid::new_v4().to_string();
    let token = epochs.token(&id).unwrap();
    assert!(epochs.current(&id, token));
    epochs.cancel(&id);
    assert!(!epochs.current(&id, token));
    let next = epochs.token(&id).unwrap();
    epochs.invalidate();
    assert!(!epochs.current(&id, next));
}
