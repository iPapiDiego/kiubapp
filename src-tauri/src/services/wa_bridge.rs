//! Supervises the sidecar and correlates bounded protocol requests and events.
pub use super::wa_bridge_state::BridgeError;
use super::{
    attachment_crypto::AttachmentsKey,
    cache::ensure_private_dir,
    failed_epochs::FailedEpochs,
    wa_bridge_state::BridgeState,
    wa_protocol::{self, Request},
};
use serde_json::{json, Value};
use std::{
    io::{BufRead, Read, Write},
    path::PathBuf,
    process::ChildStdin,
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        mpsc::Sender,
        Arc, Condvar, Mutex,
    },
    thread,
    time::{Duration, Instant},
};
use tauri::AppHandle;

#[path = "wa_bridge_app_host.rs"]
mod app_host;
#[path = "wa_bridge_process.rs"]
mod process;
#[path = "wa_bridge_set_aside.rs"]
mod set_aside;
#[path = "wa_bridge_storage_control.rs"]
mod storage_control;
#[allow(unused_imports)]
pub(crate) use process::{SupervisorDeps, SupervisorHost};
use storage_control::StorageControl;

const TIMEOUT: Duration = Duration::from_secs(30);
#[derive(Clone, Copy)]
enum Control {
    Closed,
    Stop,
    Restart,
}

/// Shared bridge state; no sensitive messages are logged.
#[derive(Default)]
pub struct WaBridge {
    stdin: Mutex<Option<ChildStdin>>,
    stdin_ready: Condvar,
    state: BridgeState,
    stopping: AtomicBool,
    started: AtomicBool,
    active: Mutex<bool>,
    control: Mutex<Option<Sender<Control>>>,
    finished: Condvar,
    sending: AtomicUsize,
    storage: StorageControl,
    logout: Mutex<Option<Instant>>,
    start_over_gate: Mutex<()>,
    key_store: Mutex<Option<Arc<dyn crate::services::data_key::KeyStore>>>,
    data_dir: Mutex<Option<PathBuf>>,
    attachments_key: Mutex<Option<AttachmentsKey>>,
    failed_epochs: Mutex<Option<Arc<FailedEpochs>>>,
}

/// Marca el cierre de sesión en curso hasta que su petición termina.
struct LogoutFlight<'a>(&'a WaBridge);
impl Drop for LogoutFlight<'_> {
    fn drop(&mut self) {
        if let Ok(mut logout) = self.0.logout.lock() {
            *logout = None;
        }
    }
}

/// Plazo de respuesta por comando; el cierre de sesión puede tardar hasta 60 s.
pub(crate) fn response_limit(cmd: &str) -> Duration {
    if matches!(
        cmd,
        "media_download"
            | "send_media"
            | "send_voice"
            | "forward_message"
            | "send_sticker"
            | "retry_message"
            | "status_post_photo"
    ) {
        Duration::from_secs(180)
    } else if matches!(
        cmd,
        "draft_get" | "draft_put" | "draft_delete" | "account_epoch" | "attachment_lookup"
    ) {
        Duration::from_secs(2)
    } else if cmd == "messages_older" {
        Duration::from_secs(40)
    } else if cmd == "logout" {
        Duration::from_secs(60)
    } else if matches!(
        cmd,
        "status" | "chats_list" | "messages_list" | "messages_around"
    ) {
        Duration::from_secs(1)
    } else {
        TIMEOUT
    }
}

/// Permite anular una orden antes de escribirla y saber que ya salió.
pub(crate) trait WriteGate {
    fn begin(&self) -> bool;
    fn written(&self);
}

/// Cuenta un envío mientras su petición sigue viva.
struct SendGuard<'a>(&'a AtomicUsize);
impl<'a> SendGuard<'a> {
    fn new(count: &'a AtomicUsize) -> Self {
        count.fetch_add(1, Ordering::AcqRel);
        Self(count)
    }
}
impl Drop for SendGuard<'_> {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::AcqRel);
    }
}

impl WaBridge {
    fn begin_logout(&self) -> LogoutFlight<'_> {
        if let Ok(mut logout) = self.logout.lock() {
            if logout.is_none() {
                *logout = Some(Instant::now());
            }
        }
        LogoutFlight(self)
    }

    fn logout_started(&self) -> Option<Instant> {
        self.logout.lock().ok().and_then(|logout| *logout)
    }

    /// Crea el puente sin arrancar todavía el supervisor.
    pub fn new() -> Arc<Self> {
        Arc::new(Self::default())
    }

    /// Clave de adjuntos derivada de la maestra cargada; nunca vuelve a leer el llavero.
    pub fn attachments_key(&self) -> Option<AttachmentsKey> {
        self.attachments_key
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .clone()
    }

    /// El supervisor la sustituye al cargar o descartar la clave maestra.
    pub(crate) fn set_attachments_key(&self, key: Option<AttachmentsKey>) {
        *self
            .attachments_key
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner()) = key;
    }

    /// Asocia el almacén de adjuntos fallidos para apartarlo al «vincular de nuevo».
    pub(crate) fn set_failed_epochs(&self, manager: Arc<FailedEpochs>) {
        *self
            .failed_epochs
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner()) = Some(manager);
    }

    pub(super) fn failed_epochs(&self) -> Option<Arc<FailedEpochs>> {
        self.failed_epochs
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .clone()
    }

    /// Starts a supervisor thread and keeps it alive for the application lifetime.
    pub fn start(app: AppHandle, data_dir: PathBuf) -> Arc<Self> {
        let bridge = Self::new();
        bridge.ensure_started(app, data_dir);
        bridge
    }

    /// Arranca el supervisor una sola vez si el llavero permitió crear la app.
    pub fn ensure_started(self: &Arc<Self>, app: AppHandle, data_dir: PathBuf) {
        if self.started.swap(true, Ordering::AcqRel) {
            return;
        }
        let worker = self.clone();
        thread::spawn(move || worker.supervise(app, data_dir));
    }

    fn binary() -> Option<PathBuf> {
        #[cfg(debug_assertions)]
        {
            let dev = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .join("binaries")
                .join(format!("wa-sidecar-{}", env!("WA_TARGET")));
            if dev.is_file() {
                return Some(dev);
            }
        }
        std::env::current_exe()
            .ok()?
            .parent()
            .map(|p| p.join("wa-sidecar"))
    }

    /// Peticiones en curso; el actualizador espera a que terminen antes de cerrar el sidecar.
    pub fn pending_requests(&self) -> usize {
        self.state.pending_count()
    }

    /// Hay un mensaje, archivo, nota de voz o estado saliendo.
    pub fn sending(&self) -> bool {
        self.sending.load(Ordering::Acquire) > 0
    }

    /// Último estado sanitizado de la conexión, para el informe de fallos.
    pub fn connection_state(&self) -> &'static str {
        self.state.connection_state()
    }

    /// Hay una llamada entrante sonando.
    pub fn ringing(&self) -> bool {
        self.state.ringing()
    }

    /// Sends a command and waits for its matching response with a deadline.
    pub fn request(&self, cmd: &str, args: Value) -> Result<Value, BridgeError> {
        self.request_bounded(cmd, args, None, None)
    }

    /// Plazo normal de respuesta, avisando a `gate` de la escritura.
    pub(crate) fn request_gated(
        &self,
        cmd: &str,
        args: Value,
        gate: &dyn WriteGate,
    ) -> Result<Value, BridgeError> {
        self.request_bounded(cmd, args, None, Some(gate))
    }

    /// Limita también la espera por la respuesta de un vaciado de borradores.
    pub(crate) fn request_draft(
        &self,
        cmd: &str,
        args: Value,
        limit: Duration,
    ) -> Result<Value, BridgeError> {
        self.request_bounded(cmd, args, Some(limit), None)
    }

    fn request_bounded(
        &self,
        cmd: &str,
        args: Value,
        limit: Option<Duration>,
        gate: Option<&dyn WriteGate>,
    ) -> Result<Value, BridgeError> {
        let result = self.request_bounded_inner(cmd, args, limit, gate);
        if let Err(error) = &result {
            if !(matches!(error, BridgeError::Unavailable)
                && self.storage_status().get("phase").and_then(Value::as_str) != Some("ready"))
            {
                crate::services::failure_report::record_bridge_error(cmd, error);
            }
        }
        result
    }

    fn request_bounded_inner(
        &self,
        cmd: &str,
        args: Value,
        limit: Option<Duration>,
        gate: Option<&dyn WriteGate>,
    ) -> Result<Value, BridgeError> {
        let started = std::time::Instant::now();
        let _sending = matches!(
            cmd,
            "send_text"
                | "send_media"
                | "send_voice"
                | "forward_message"
                | "edit_message"
                | "delete_message"
                | "pin_message"
                | "status_post_text"
                | "status_reply"
                | "send_sticker"
                | "send_poll"
                | "send_location"
                | "send_contacts"
                | "vote_poll"
                | "retry_message"
                | "status_post_photo"
                | "status_delete"
        )
        .then(|| SendGuard::new(&self.sending));
        let id = uuid::Uuid::new_v4().to_string();
        let mut bytes = serde_json::to_vec(&Request {
            v: 1,
            id: &id,
            cmd,
            args,
        })
        .map_err(|_| BridgeError::Unavailable)?;
        bytes.push(b'\n');
        let slot = self.stdin.lock().map_err(|_| BridgeError::Unavailable)?;
        let mut slot = if matches!(
            cmd,
            "status"
                | "chats_list"
                | "messages_list"
                | "messages_search"
                | "messages_around"
                | "messages_older"
        ) {
            self.stdin_ready
                .wait_timeout_while(slot, Duration::from_millis(500), |slot| {
                    slot.is_none() && !self.stopping.load(Ordering::Acquire)
                })
                .map_err(|_| BridgeError::Unavailable)?
                .0
        } else {
            slot
        };
        let stdin = slot.as_mut().ok_or(BridgeError::Unavailable)?;
        if limit.is_some_and(|limit| started.elapsed() >= limit)
            || gate.is_some_and(|gate| !gate.begin())
        {
            return Err(BridgeError::Timeout);
        }
        let recv = self.state.register(&id)?;
        let sent = stdin.write_all(&bytes).is_ok();
        drop(slot);
        if sent {
            // Un cierre cuenta como en curso solo desde que la orden salió entera, antes de avisar.
            let _logout = matches!(cmd, "logout").then(|| self.begin_logout());
            if let Some(gate) = gate {
                gate.written();
            }
            self.state.wait(
                &id,
                recv,
                response_limit(cmd).min(limit.map_or(Duration::MAX, |value| {
                    value.saturating_sub(started.elapsed())
                })),
            )
        } else {
            self.state.remove(&id);
            Err(BridgeError::Unavailable)
        }
    }

    /// Reinicia el sidecar atascado sin esperar al mutex de stdin, salvo si hay un cierre en curso.
    pub fn restart_unresponsive(&self) {
        if self.logout_started().is_some() {
            return;
        }
        if let Ok(control) = self.control.lock() {
            if let Some(control) = control.as_ref() {
                let _ = control.send(Control::Restart);
            }
        }
    }

    /// Stops the sidecar without waiting for a blocked stdin writer.
    pub fn shutdown_without_request(&self) {
        self.stopping.store(true, Ordering::Release);
        self.stdin_ready.notify_all();
        self.storage.wake();
        if let Ok(control) = self.control.lock() {
            if let Some(control) = control.as_ref() {
                let _ = control.send(Control::Stop);
            }
        }
        if let Ok(active) = self.active.lock() {
            let _ = self
                .finished
                .wait_timeout_while(active, Duration::from_secs(4), |active| *active);
        }
    }

    /// Asks the sidecar to shut down and bounds the wait before forced termination.
    pub fn shutdown(&self) {
        self.stopping.store(true, Ordering::Release);
        self.stdin_ready.notify_all();
        self.storage.wake();
        if let Ok(mut slot) = self.stdin.lock() {
            if let Some(stdin) = slot.as_mut() {
                let id = uuid::Uuid::new_v4().to_string();
                if let Ok(mut line) = serde_json::to_vec(&Request {
                    v: 1,
                    id: &id,
                    cmd: "shutdown",
                    args: json!({}),
                }) {
                    line.push(b'\n');
                    let _ = stdin.write_all(&line);
                }
            }
        }
        if let Ok(control) = self.control.lock() {
            if let Some(control) = control.as_ref() {
                let _ = control.send(Control::Stop);
            }
        }
        if let Ok(active) = self.active.lock() {
            let _ = self
                .finished
                .wait_timeout_while(active, Duration::from_secs(4), |active| *active);
        }
    }
}

// Discard an oversized frame in bounded chunks and resume at the next newline.
fn read_protocol_line(reader: &mut impl BufRead) -> std::io::Result<Option<Vec<u8>>> {
    loop {
        let mut line = Vec::new();
        let read = reader
            .by_ref()
            .take((wa_protocol::MAX_LINE + 2) as u64)
            .read_until(b'\n', &mut line)?;
        if read == 0 {
            return Ok(None);
        }
        if line.last() == Some(&b'\n') {
            line.pop();
            if line.last() == Some(&b'\r') {
                line.pop();
            }
            if line.len() <= wa_protocol::MAX_LINE {
                return Ok(Some(line));
            }
            continue;
        }
        loop {
            let buffer = reader.fill_buf()?;
            if buffer.is_empty() {
                return Ok(None);
            }
            let newline = buffer.iter().position(|&byte| byte == b'\n');
            let consumed = newline.map_or(buffer.len(), |i| i + 1);
            reader.consume(consumed);
            if newline.is_some() {
                break;
            }
        }
    }
}

#[cfg(test)]
#[path = "wa_bridge_lines_tests.rs"]
mod wa_bridge_lines_tests;

#[cfg(test)]
#[path = "wa_bridge_startup_tests.rs"]
mod wa_bridge_startup_tests;

#[cfg(test)]
#[path = "wa_bridge_drafts_blocked_tests.rs"]
mod drafts_blocked_tests;

#[cfg(test)]
#[path = "wa_bridge_draft_read_tests.rs"]
mod draft_read_tests;

#[cfg(test)]
#[path = "wa_bridge_supervisor_harness.rs"]
mod supervisor_harness;

#[cfg(test)]
#[path = "wa_bridge_extra_tests.rs"]
mod extra_tests;

#[cfg(test)]
#[path = "wa_bridge_attachment_key_tests.rs"]
mod attachment_key_tests;

#[cfg(test)]
#[path = "wa_bridge_backup_tests.rs"]
mod backup_tests;
