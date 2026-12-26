use super::*;

struct Fixture {
    root: PathBuf,
    state: DroppedFiles,
}

impl Fixture {
    fn new() -> Self {
        let root = std::env::temp_dir()
            .canonicalize()
            .unwrap()
            .join(format!("wa-staging-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();
        let state = DroppedFiles::default();
        state.init(&root);
        Self { root, state }
    }
    fn file(&self, name: &str) -> PathBuf {
        let path = self.root.join(name);
        fs::write(&path, b"fixture").unwrap();
        path
    }
    fn item(&self, name: &str, kind: &'static str) -> Item {
        let root = self.state.lock().root();
        Item::load(&self.file(name), kind, root.as_deref()).unwrap()
    }
    fn staged(&self) -> usize {
        fs::read_dir(self.root.join("wa-media/staged")).map_or(0, |dir| dir.count())
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}

fn outgoing(item: Item, client_id: &str) -> Outgoing {
    Outgoing {
        item,
        chat_jid: "123@s.whatsapp.net".into(),
        caption: None,
        reply_to: None,
        client_id: client_id.into(),
        mentions: Vec::new(),
    }
}

#[test]
fn adds_to_the_batch_and_removes_keeping_indexes() {
    let fx = Fixture::new();
    let photo = fx.item("a.png", "image");
    fx.state.lock().add(vec![photo]);
    let batch = fx.state.lock().batch_id.clone().unwrap();
    let doc = fx.item("b.pdf", "document");
    fx.state.lock().add(vec![doc]);
    let mut state = fx.state.lock();
    assert_eq!(state.batch_id.as_deref(), Some(batch.as_str()));
    let list = state.list();
    assert_eq!(list.len(), 2);
    assert_eq!(list[0]["size"], 7);
    assert_eq!(list[0]["preview"]["mime"], "image/png");
    assert!(list[1]["preview"].is_null());
    assert!(list.iter().all(|v| v.get("path").is_none()));
    assert!(state.remove(&batch, 0));
    assert_eq!(fx.staged(), 0);
    assert_eq!(state.list()[0]["index"], 1);
}

#[test]
fn caps_the_batch_at_twenty() {
    let fx = Fixture::new();
    let items: Vec<_> = (0..25)
        .map(|n| fx.item(&format!("{n}.png"), "image"))
        .collect();
    let mut state = fx.state.lock();
    state.add(items);
    assert_eq!(state.list().len(), MAX_BATCH);
    assert_eq!(state.room(), 0);
    assert_eq!(fx.staged(), MAX_BATCH);
}

#[test]
fn rejects_a_wrong_batch() {
    let fx = Fixture::new();
    let doc = fx.item("a.pdf", "document");
    let mut state = fx.state.lock();
    state.add(vec![doc]);
    assert!(!state.remove("otro", 0));
    assert!(state.take("otro", 0).is_none());
    assert_eq!(state.list().len(), 1);
}

#[test]
fn keeps_failed_sends_for_retry_until_discarded_or_purged() {
    let fx = Fixture::new();
    let photo = fx.item("a.png", "image");
    let mut state = fx.state.lock();
    state.add(vec![photo]);
    let batch = state.batch_id.clone().unwrap();
    let rev = state.purge_rev;
    let item = state.take(&batch, 0).unwrap();
    assert!(state.take(&batch, 0).is_none());
    state.stash(outgoing(item, "c1"), rev);
    state.clear_batch();
    assert_eq!(fx.staged(), 1);
    let again = state.take_retry("c1").unwrap();
    state.stash(again, rev);
    state.discard("c1");
    assert!(state.take_retry("c1").is_none());
    assert_eq!(fx.staged(), 0);
}

#[test]
fn limits_retries_and_forgets_in_flight_sends_after_purge() {
    let fx = Fixture::new();
    let first = fx.item("first.png", "image");
    let rest: Vec<_> = (0..MAX_RETRY)
        .map(|_| fx.item("a.pdf", "document"))
        .collect();
    let late = fx.item("late.png", "image");
    let mut state = fx.state.lock();
    let rev = state.purge_rev;
    state.stash(outgoing(first, "first"), rev);
    for (n, item) in rest.into_iter().enumerate() {
        state.stash(outgoing(item, &n.to_string()), rev);
    }
    assert!(state.take_retry("first").is_none());
    state.purge();
    assert!(state.take_retry("0").is_none());
    state.stash(outgoing(late, "late"), rev);
    assert!(state.take_retry("late").is_none());
    assert_eq!(fx.staged(), 0);
}

#[test]
fn cleans_staged_copies_on_purge_and_startup() {
    let fx = Fixture::new();
    let photo = fx.item("a.png", "image");
    fx.state.lock().add(vec![photo]);
    assert_eq!(fx.staged(), 1);
    fx.state.purge();
    assert!(!fx.root.join("wa-media/staged").exists());
    let orphan = fx.root.join("wa-media/staged/orphan");
    fs::create_dir_all(&orphan).unwrap();
    fx.state.init(&fx.root);
    assert!(!orphan.exists());
}

#[cfg(unix)]
#[test]
fn staged_copies_are_private_and_symlinks_are_rejected() {
    use std::os::unix::fs::{symlink, PermissionsExt};
    let fx = Fixture::new();
    let photo = fx.item("a.png", "image");
    let preview = photo.preview.as_ref().unwrap();
    let mode = |path: &Path| fs::metadata(path).unwrap().permissions().mode() & 0o777;
    assert_eq!(mode(&preview.dir), 0o700);
    assert_eq!(mode(&preview.file), 0o600);
    assert_eq!(mode(preview.dir.parent().unwrap()), 0o700);
    let link = fx.root.join("link.png");
    symlink(&photo.path, &link).unwrap();
    assert!(Item::load(&link, "image", fx.state.lock().root().as_deref()).is_none());
}

#[test]
fn attachment_survives_a_failed_preview() {
    let fx = Fixture::new();
    let blocked = fx.file("not-a-dir").join("staged");
    let item = Item::load(&fx.file("a.png"), "image", Some(&blocked)).unwrap();
    assert!(item.preview.is_none());
}
