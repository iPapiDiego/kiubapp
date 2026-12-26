use super::*;
use std::sync::mpsc;

fn draft(text: &str) -> Draft {
    Draft {
        chat_jid: "123@g.us".into(),
        text: text.into(),
        mentions: Vec::new(),
    }
}

#[test]
fn blocked_writer_does_not_delay_detaching_the_next_pending_draft() {
    let service = Arc::new(DraftService::default());
    service.inner.lock().unwrap().update(0, 1, draft("first"));
    let detached = service.take_pending();
    let (started_tx, started_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let worker = service.clone();
    let join = std::thread::spawn(move || {
        worker.write_detached(
            detached,
            Instant::now() + Duration::from_secs(5),
            |_, _, _| {
                started_tx.send(()).unwrap();
                release_rx.recv().unwrap();
            },
        )
    });
    started_rx.recv_timeout(Duration::from_secs(1)).unwrap();
    service.inner.lock().unwrap().update(0, 2, draft("second"));
    let began = Instant::now();
    let detached = service.take_pending();
    assert!(began.elapsed() < Duration::from_millis(1000));
    assert_eq!(detached.len(), 1);
    assert!(service.inner.lock().unwrap().pending.is_empty());
    release_tx.send(()).unwrap();
    join.join().unwrap();
}

#[test]
fn account_reset_while_writer_blocked_discards_old_detached_save() {
    let service = Arc::new(DraftService::default());
    service.inner.lock().unwrap().update(0, 1, draft("first"));
    let first = service.take_pending();
    let (started_tx, started_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let writer = service.clone();
    let join = std::thread::spawn(move || {
        writer.write_detached(first, Instant::now() + Duration::from_secs(5), |_, _, _| {
            started_tx.send(()).unwrap();
            release_rx.recv().unwrap();
        })
    });
    started_rx.recv_timeout(Duration::from_secs(1)).unwrap();
    service
        .inner
        .lock()
        .unwrap()
        .update(0, 2, draft("old account"));
    let old = service.take_pending();
    service.reset();
    let (saved_tx, saved_rx) = mpsc::channel();
    let worker = service.clone();
    let stale = std::thread::spawn(move || {
        worker.write_detached(old, Instant::now() + Duration::from_secs(5), |_, _, _| {
            saved_tx.send(()).unwrap();
        })
    });
    release_tx.send(()).unwrap();
    join.join().unwrap();
    stale.join().unwrap();
    assert!(saved_rx.try_recv().is_err());
    assert!(service.generation().is_none());
}

#[test]
fn exit_returns_at_deadline_when_writer_is_blocked() {
    let service = Arc::new(DraftService::default());
    service.inner.lock().unwrap().update(0, 1, draft("pending"));
    let (ready_tx, ready_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let worker = service.clone();
    let join = std::thread::spawn(move || {
        let _writer = worker.writer.lock().unwrap();
        ready_tx.send(()).unwrap();
        release_rx.recv().unwrap();
    });
    ready_rx.recv_timeout(Duration::from_secs(1)).unwrap();
    let started = Instant::now();
    assert!(!service.flush_exit(WaBridge::new()));
    assert!(started.elapsed() < Duration::from_millis(2500));
    release_tx.send(()).unwrap();
    join.join().unwrap();
}
