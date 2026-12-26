use super::*;

fn draft(text: &str) -> Draft {
    Draft {
        chat_jid: "123@g.us".into(),
        text: text.into(),
        mentions: vec![],
    }
}

#[test]
fn lock_detaches_pending_text_before_background_write() {
    let service = DraftService::default();
    {
        let mut state = service.inner.lock().unwrap();
        assert!(state.update(0, 1, draft("private")));
    }
    let pending = service.take_pending();
    assert_eq!(pending.len(), 1);
    assert!(service.inner.lock().unwrap().pending("123@g.us").is_none());
}

#[test]
fn exit_detaches_each_pending_chat_and_preserves_revisions() {
    let service = DraftService::default();
    {
        let mut state = service.inner.lock().unwrap();
        assert!(state.update(0, 2, draft("pending")));
    }
    let pending = service.take_pending();
    assert_eq!(pending[0].1, 2);
    assert_eq!(pending[0].2.text, "pending");
    assert!(service.take_pending().is_empty());
}

#[test]
fn detached_save_does_not_resurrect_a_cleared_or_previous_account() {
    let service = DraftService::default();
    {
        let mut state = service.inner.lock().unwrap();
        assert!(state.update(0, 1, draft("old")));
    }
    let old = service.take_pending();
    {
        let mut state = service.inner.lock().unwrap();
        assert!(state.update(0, 2, draft("")));
    }
    let mut writes = Vec::new();
    service.write_detached(old, Instant::now() + Duration::from_secs(1), |cmd, _, _| {
        writes.push(cmd.to_owned())
    });
    assert!(writes.is_empty());
    let cleared = service.take_pending();
    service.write_detached(
        cleared,
        Instant::now() + Duration::from_secs(1),
        |cmd, _, _| writes.push(cmd.to_owned()),
    );
    assert_eq!(writes, ["draft_delete"]);
    {
        let mut state = service.inner.lock().unwrap();
        assert!(state.update(0, 3, draft("previous account")));
    }
    let old_account = service.take_pending();
    service.reset();
    service.write_detached(
        old_account,
        Instant::now() + Duration::from_secs(1),
        |cmd, _, _| writes.push(cmd.to_owned()),
    );
    assert_eq!(writes, ["draft_delete"]);
}

#[test]
fn lock_and_exit_flushes_write_pending_payloads() {
    for _ in 0..2 {
        let service = DraftService::default();
        service.inner.lock().unwrap().update(0, 1, draft("pending"));
        let detached = service.take_pending();
        let mut saved = Vec::new();
        service.write_detached(
            detached,
            Instant::now() + Duration::from_secs(1),
            |cmd, value, _| saved.push((cmd.to_owned(), value)),
        );
        assert_eq!(saved[0].0, "draft_put");
        assert_eq!(saved[0].1["text"], "pending");
        assert!(service.inner.lock().unwrap().pending("123@g.us").is_none());
    }
}

#[test]
fn pending_drafts_are_bounded_and_evicted_revisions_cannot_return() {
    let mut state = DraftState::default();
    for revision in 1..=501 {
        let mut item = draft("pending");
        item.chat_jid = format!("{revision}@g.us");
        assert!(state.update(0, revision, item));
    }
    assert_eq!(state.pending.len(), 500);
    assert!(!state.update(
        0,
        1,
        Draft {
            chat_jid: "1@g.us".into(),
            text: "old".into(),
            mentions: vec![]
        }
    ));
}

#[test]
fn obsolete_timer_cannot_flush_a_newer_keystroke() {
    let mut state = DraftState::default();
    assert!(state.update(0, 1, draft("a")));
    assert!(state.update(0, 2, draft("ab")));
    assert!(!state.is_current("123@g.us", 0, 1));
    assert!(state.is_current("123@g.us", 0, 2));
}

#[test]
fn older_save_cannot_restore_deleted_draft() {
    let mut state = DraftState::default();
    let generation = state.generation;
    assert!(state.update(generation, 2, draft("")));
    assert!(!state.update(generation, 1, draft("old")));
    assert_eq!(state.pending("123@g.us").map(|d| d.text.as_str()), Some(""));
}

#[test]
fn account_reset_discards_pending_and_rejects_old_generation() {
    let mut state = DraftState::default();
    let generation = state.generation;
    assert!(state.update(generation, 1, draft("private")));
    state.reset();
    assert!(state.pending("123@g.us").is_none());
    assert!(!state.update(generation, 2, draft("old")));
}
