use super::*;
use std::sync::{atomic::AtomicBool, mpsc};

#[test]
fn actionable_error_waits_for_explicit_retry() {
    let storage = Arc::new(StorageControl::default());
    *storage.state.lock().unwrap() = Some(json!({"phase":"key_error", "code":"key_missing"}));
    assert!(storage.should_wait());
    let clone = storage.clone();
    let (tx, rx) = mpsc::channel();
    let waiter = thread::spawn(move || {
        let mut seen = 0;
        clone.wait(&AtomicBool::new(false), &mut seen);
        tx.send(()).unwrap();
    });
    assert!(rx.recv_timeout(Duration::from_millis(50)).is_err());
    *storage.generation.lock().unwrap() += 1;
    storage.wake();
    assert!(rx.recv_timeout(Duration::from_secs(2)).is_ok());
    waiter.join().unwrap();
}

#[test]
fn busy_error_allows_automatic_attempt() {
    let storage = StorageControl::default();
    *storage.state.lock().unwrap() = Some(json!({"phase":"error", "code":"busy"}));
    assert!(!storage.should_wait());
}
