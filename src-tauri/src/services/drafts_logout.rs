//! Cierre de sesión coordinado con la escritura de borradores.
use super::DraftService;
use crate::services::wa_bridge::{BridgeError, WaBridge, WriteGate};
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc,
    },
    time::{Duration, Instant},
};

/// Plazo para llegar a escribir la orden. La respuesta usa el plazo normal del
/// puente: el sidecar puede tardar hasta unos 18 s en cerrar.
const WRITE_LIMIT: Duration = Duration::from_secs(2);

type LogoutResult = Result<serde_json::Value, BridgeError>;

enum Step {
    Written,
    Done(LogoutResult),
}

/// Avisa del avance de la orden y permite anularla antes de escribirla.
pub(super) struct Progress {
    cancelled: Arc<AtomicBool>,
    send: mpsc::Sender<Step>,
}

impl WriteGate for Progress {
    fn begin(&self) -> bool {
        !self.cancelled.load(Ordering::Acquire)
    }
    fn written(&self) {
        let _ = self.send.send(Step::Written);
    }
}

/// Ejecuta `run` en otro hilo. El segundo valor indica que la orden no llegó a
/// escribirse a tiempo y que el sidecar está atascado.
pub(super) fn await_logout(
    limit: Duration,
    run: impl FnOnce(&Progress) -> LogoutResult + Send + 'static,
) -> (LogoutResult, bool) {
    let cancelled = Arc::new(AtomicBool::new(false));
    let (send, recv) = mpsc::channel();
    let progress = Progress {
        cancelled: cancelled.clone(),
        send,
    };
    std::thread::spawn(move || {
        let result = run(&progress);
        let _ = progress.send.send(Step::Done(result));
    });
    match recv.recv_timeout(limit) {
        Ok(Step::Done(result)) => {
            let stuck = matches!(result, Err(BridgeError::Timeout));
            (result, stuck)
        }
        Ok(Step::Written) => match recv.recv() {
            Ok(Step::Done(result)) => (result, false),
            _ => (Err(BridgeError::Unavailable), false),
        },
        Err(mpsc::RecvTimeoutError::Timeout) => {
            cancelled.store(true, Ordering::Release);
            (Err(BridgeError::Timeout), true)
        }
        Err(mpsc::RecvTimeoutError::Disconnected) => (Err(BridgeError::Unavailable), false),
    }
}

impl DraftService {
    /// Espera la escritura en curso y cierra sesión. Los borradores pendientes
    /// solo se descartan si el sidecar lo confirma.
    pub fn logout(self: &Arc<Self>, bridge: Arc<WaBridge>) -> LogoutResult {
        {
            let mut state = self.inner.lock().map_err(|_| BridgeError::Unavailable)?;
            if state.logging_out {
                return Err(BridgeError::Unavailable);
            }
            state.logging_out = true;
        }
        let deadline = Instant::now() + WRITE_LIMIT;
        let service = self.clone();
        let worker_bridge = bridge.clone();
        let (result, stuck) = await_logout(WRITE_LIMIT, move |progress| {
            let _writer = loop {
                match service.writer.try_lock() {
                    Ok(guard) => break guard,
                    Err(std::sync::TryLockError::Poisoned(_)) => {
                        return Err(BridgeError::Unavailable)
                    }
                    Err(std::sync::TryLockError::WouldBlock) => {
                        if Instant::now() >= deadline {
                            return Err(BridgeError::Timeout);
                        }
                        std::thread::sleep(Duration::from_millis(10));
                    }
                }
            };
            worker_bridge.request_gated("logout", serde_json::json!({}), progress)
        });
        if stuck {
            bridge.restart_unresponsive();
        }
        if let Ok(mut state) = self.inner.lock() {
            state.logging_out = false;
            if result.is_ok() || state.reset_deferred {
                state.reset();
            }
            state.reset_deferred = false;
        }
        result
    }
}
