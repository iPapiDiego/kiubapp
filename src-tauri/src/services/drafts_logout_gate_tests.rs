use super::*;
use crate::services::wa_bridge::WriteGate;
use std::sync::mpsc;

fn draft(text: &str) -> Draft {
    Draft {
        chat_jid: "123@g.us".into(),
        text: text.into(),
        mentions: vec![],
    }
}

fn with_pending() -> Arc<DraftService> {
    let service = Arc::new(DraftService::default());
    assert!(service.inner.lock().unwrap().update(0, 1, draft("pending")));
    service
}

/// El sidecar puede tardar hasta unos 18 s en cerrar: el plazo corto es solo
/// para llegar a escribir la orden, no para su respuesta.
#[test]
fn a_written_logout_waits_for_a_slow_reply() {
    let result = await_logout(Duration::from_millis(50), |progress| {
        assert!(progress.begin());
        progress.written();
        std::thread::sleep(Duration::from_millis(200));
        Ok(serde_json::json!({"remote": true}))
    });
    assert_eq!(result.0.unwrap()["remote"], true);
    assert!(!result.1);
}

#[test]
fn a_logout_that_cannot_be_written_is_cancelled_in_time() {
    let (late_tx, late_rx) = mpsc::channel();
    let started = Instant::now();
    let result = await_logout(Duration::from_millis(50), move |progress| {
        std::thread::sleep(Duration::from_millis(2000));
        late_tx.send(progress.begin()).unwrap();
        Err(crate::services::wa_bridge::BridgeError::Timeout)
    });
    assert!(started.elapsed() < Duration::from_millis(1000));
    assert!(result.0.is_err());
    assert!(result.1, "hay que reiniciar el sidecar atascado");
    assert!(
        !late_rx.recv_timeout(Duration::from_secs(10)).unwrap(),
        "la orden no puede salir después de darla por no enviada"
    );
}

#[test]
fn a_blocked_write_is_reported_as_stuck() {
    let (release_tx, release_rx) = mpsc::channel::<()>();
    let result = await_logout(Duration::from_millis(50), move |progress| {
        assert!(progress.begin());
        // write_all no vuelve: nunca llega a `written`.
        let _ = release_rx.recv_timeout(Duration::from_secs(1));
        Err(crate::services::wa_bridge::BridgeError::Unavailable)
    });
    assert!(result.0.is_err());
    assert!(result.1);
    drop(release_tx);
}

#[test]
fn lock_flush_does_not_wait_for_a_logout_that_holds_the_writer() {
    let service = with_pending();
    let pending = service.take_pending();
    service.inner.lock().unwrap().logging_out = true;
    let _writer = service.writer.lock().unwrap();
    let mut calls = 0;
    let started = Instant::now();
    service.write_detached(
        pending,
        Instant::now() + Duration::from_secs(1),
        |_, _, _| calls += 1,
    );
    assert!(started.elapsed() < Duration::from_millis(500));
    assert_eq!(calls, 0);
    assert!(service.inner.lock().unwrap().pending("123@g.us").is_some());
}

#[test]
fn scheduled_save_does_not_slip_into_a_logout() {
    let service = with_pending();
    service.inner.lock().unwrap().logging_out = true;
    let bridge = WaBridge::new();
    let started = Instant::now();
    service.flush_one(&bridge, "123@g.us", 0, 1);
    // Sin sidecar, una petición real esperaría y fallaría; no debe ni intentarse.
    assert!(started.elapsed() < Duration::from_millis(100));
    assert!(service.inner.lock().unwrap().pending("123@g.us").is_some());
}
