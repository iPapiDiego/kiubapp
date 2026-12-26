use super::*;
use std::sync::mpsc;
use std::time::Instant;

#[test]
fn forced_shutdown_signals_supervisor_while_stdin_is_locked() {
    let bridge = WaBridge::new();
    *bridge.active.lock().unwrap() = true;
    let (control_tx, control_rx) = mpsc::channel();
    *bridge.control.lock().unwrap() = Some(control_tx);
    let (ready_tx, ready_rx) = mpsc::channel();
    let worker = bridge.clone();
    let join = std::thread::spawn(move || {
        let _blocked_writer = worker.stdin.lock().unwrap();
        ready_tx.send(()).unwrap();
        assert!(matches!(
            control_rx.recv_timeout(Duration::from_secs(1)),
            Ok(Control::Stop)
        ));
        *worker.active.lock().unwrap() = false;
        worker.finished.notify_all();
    });
    ready_rx.recv_timeout(Duration::from_secs(1)).unwrap();
    let start = Instant::now();
    bridge.shutdown_without_request();
    assert!(start.elapsed() < Duration::from_secs(1));
    join.join().unwrap();
}

#[test]
fn unresponsive_sidecar_is_restarted_without_waiting_for_stdin() {
    let bridge = WaBridge::new();
    let (control_tx, control_rx) = mpsc::channel();
    *bridge.control.lock().unwrap() = Some(control_tx);
    let _writer = bridge.stdin.lock().unwrap();
    let started = Instant::now();
    bridge.restart_unresponsive();
    assert!(started.elapsed() < Duration::from_millis(1000));
    assert!(matches!(
        control_rx.recv_timeout(Duration::from_secs(1)),
        Ok(Control::Restart)
    ));
    assert!(!bridge.stopping.load(Ordering::Acquire));
}
