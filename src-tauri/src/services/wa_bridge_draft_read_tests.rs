use super::*;
use crate::services::drafts::DraftService;
use std::sync::mpsc;
use std::time::Instant;

#[test]
fn a_slow_draft_read_never_restarts_the_sidecar_nor_piles_up_threads() {
    let bridge = WaBridge::new();
    let (control_tx, control_rx) = mpsc::channel();
    *bridge.control.lock().unwrap() = Some(control_tx);
    let stuck = bridge.stdin.lock().unwrap();
    let service = Arc::new(DraftService::default());

    for _ in 0..2 {
        let started = Instant::now();
        assert!(service.read(bridge.clone(), "123@g.us".into(), 0).is_none());
        assert!(started.elapsed() < Duration::from_millis(2500));
        // El servicio y, como mucho, un hilo de lectura.
        assert_eq!(Arc::strong_count(&service), 2);
    }
    assert!(
        control_rx.try_recv().is_err(),
        "leer no reinicia el sidecar"
    );

    drop(stuck);
    let started = Instant::now();
    while Arc::strong_count(&service) > 1 {
        assert!(started.elapsed() < Duration::from_secs(2));
        std::thread::sleep(Duration::from_millis(10));
    }
}
