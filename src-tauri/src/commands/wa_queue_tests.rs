use super::*;

fn fixture() -> (PathBuf, DroppedFiles) {
    let root = std::env::temp_dir()
        .canonicalize()
        .unwrap()
        .join(format!("wa-queue-{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&root).unwrap();
    let state = DroppedFiles::default();
    state.init(&root);
    state
        .lock()
        .set_scope(true, Some("a@s.whatsapp.net".into()));
    (root, state)
}

fn add(root: &Path, state: &DroppedFiles, names: &[&str]) -> String {
    let staged = state.lock().root();
    let items = names
        .iter()
        .map(|name| {
            fs::write(root.join(name), b"fixture").unwrap();
            Item::load(&root.join(name), "image", staged.as_deref()).unwrap()
        })
        .collect();
    state.lock().add(items);
    state.lock().batch_id.clone().unwrap()
}

fn order(index: usize, client_id: &str) -> Order {
    Order {
        index,
        chat_jid: "a@s.whatsapp.net".into(),
        kind: "image".into(),
        caption: None,
        reply_to: None,
        client_id: client_id.into(),
        mentions: Vec::new(),
    }
}

#[test]
fn queued_files_survive_clearing_changing_chat_and_new_drops() {
    let (root, state) = fixture();
    let batch = add(&root, &state, &["a.png", "b.png"]);
    assert!(state
        .lock()
        .enqueue(&batch, vec![order(0, "c0"), order(1, "c1")]));
    assert!(state.lock().list().is_empty());
    let next = add(&root, &state, &["c.png"]);
    assert_ne!(next, batch);
    state.lock().clear_batch();
    state.lock().set_scope(false, None);
    let mut locked = state.lock();
    assert!(locked.take_queued("c0").is_some());
    assert!(locked.take_queued("c1").is_some());
    assert!(locked.take_queued("c1").is_none());
    drop(locked);
    let _ = fs::remove_dir_all(root);
}

#[test]
fn enqueue_is_all_or_nothing() {
    let (root, state) = fixture();
    let batch = add(&root, &state, &["a.png"]);
    let mut locked = state.lock();
    assert!(!locked.enqueue(&batch, vec![order(0, "c0"), order(5, "c5")]));
    assert!(!locked.enqueue(&batch, vec![order(0, "c0"), order(0, "c1")]));
    assert!(!locked.enqueue("otro", vec![order(0, "c0")]));
    assert_eq!(locked.list().len(), 1);
    drop(locked);
    let _ = fs::remove_dir_all(root);
}

#[test]
fn enqueue_rejects_orders_for_another_chat_without_touching_the_batch() {
    let (root, state) = fixture();
    let batch = add(&root, &state, &["a.png"]);
    let mut wrong = order(0, "c0");
    wrong.chat_jid = "b@s.whatsapp.net".into();
    assert!(!state.lock().enqueue(&batch, vec![wrong]));
    assert_eq!(state.lock().list().len(), 1);
    assert!(state.lock().enqueue(&batch, vec![order(0, "c0")]));
    assert_eq!(state.lock().list().len(), 0);
    let _ = fs::remove_dir_all(root);
}

#[test]
fn purge_and_discard_forget_queued_files() {
    let (root, state) = fixture();
    let batch = add(&root, &state, &["a.png", "b.png"]);
    state
        .lock()
        .enqueue(&batch, vec![order(0, "c0"), order(1, "c1")]);
    state.lock().discard("c0");
    assert!(state.lock().take_queued("c0").is_none());
    state.purge();
    assert!(state.lock().take_queued("c1").is_none());
    let _ = fs::remove_dir_all(root);
}

#[test]
fn switching_chat_drops_the_batch_and_cancels_copies_in_flight() {
    let (root, state) = fixture();
    let rev = state.lock().batch_rev;
    state
        .lock()
        .set_scope(true, Some("a@s.whatsapp.net".into()));
    assert_eq!(state.lock().batch_rev, rev);
    state
        .lock()
        .set_scope(true, Some("b@s.whatsapp.net".into()));
    assert_ne!(state.lock().batch_rev, rev);
    assert_eq!(state.lock().chat.as_deref(), Some("b@s.whatsapp.net"));
    let _ = fs::remove_dir_all(root);
}
