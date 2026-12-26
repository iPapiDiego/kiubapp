use super::*;
use std::sync::mpsc;

fn draft(text: &str) -> Draft {
    Draft {
        chat_jid: "123@g.us".into(),
        text: text.into(),
        mentions: vec![],
    }
}

#[test]
fn unsuccessful_logout_preserves_pending_and_generation() {
    let service = Arc::new(DraftService::default());
    {
        let mut state = service.inner.lock().unwrap();
        assert!(state.update(0, 1, draft("pending")));
    }
    assert!(service.logout(WaBridge::new()).is_err());
    let mut state = service.inner.lock().unwrap();
    assert_eq!(state.generation, 0);
    assert_eq!(state.pending("123@g.us").unwrap().text, "pending");
    assert!(state.update(0, 2, draft("next")));
}

#[test]
fn blocked_writer_limits_read_and_logout() {
    let service = Arc::new(DraftService::default());
    {
        let mut state = service.inner.lock().unwrap();
        assert!(state.update(0, 1, draft("pending")));
    }
    let (ready_tx, ready_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let worker = service.clone();
    let join = std::thread::spawn(move || {
        let _writer = worker.writer.lock().unwrap();
        ready_tx.send(()).unwrap();
        release_rx.recv().unwrap();
    });
    ready_rx.recv().unwrap();
    let start = Instant::now();
    assert!(service
        .read(WaBridge::new(), "123@g.us".into(), 0)
        .is_none());
    assert!(start.elapsed() < Duration::from_millis(2500));
    let start = Instant::now();
    assert!(service.logout(WaBridge::new()).is_err());
    assert!(start.elapsed() < Duration::from_millis(2500));
    release_tx.send(()).unwrap();
    join.join().unwrap();
    assert_eq!(
        service
            .inner
            .lock()
            .unwrap()
            .pending("123@g.us")
            .unwrap()
            .text,
        "pending"
    );
}

#[test]
fn no_update_or_session_is_available_while_logout_is_active() {
    let service = Arc::new(DraftService::default());
    {
        let mut state = service.inner.lock().unwrap();
        state.logging_out = true;
        assert!(!state.update(0, 1, draft("blocked")));
    }
    assert!(service.generation().is_none());
    assert!(service.session().is_none());
}

#[test]
fn lock_flush_during_failed_logout_keeps_pending_without_writing() {
    let service = DraftService::default();
    {
        let mut state = service.inner.lock().unwrap();
        assert!(state.update(0, 1, draft("pending")));
    }
    let pending = service.take_pending();
    service.inner.lock().unwrap().logging_out = true;
    let mut calls = 0;
    service.write_detached(
        pending,
        Instant::now() + Duration::from_secs(1),
        |_, _, _| calls += 1,
    );
    assert_eq!(calls, 0);
    assert_eq!(
        service
            .inner
            .lock()
            .unwrap()
            .pending("123@g.us")
            .unwrap()
            .text,
        "pending"
    );
}
