//! Supervises the sidecar and correlates bounded protocol requests and events.
pub use super::wa_bridge_state::BridgeError;
use super::{
    cache::ensure_private_dir,
    wa_bridge_state::BridgeState,
    wa_protocol::{self, Request},
};
use serde_json::{json, Value};
use std::{
    io::{BufRead, BufReader, Read, Write},
    path::PathBuf,
    process::{ChildStdin, Command, Stdio},
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        mpsc::{self, Sender},
        Arc, Condvar, Mutex,
    },
    thread,
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager};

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
    /// Crea el puente sin arrancar todavía el supervisor.
    pub fn new() -> Arc<Self> {
        Arc::new(Self::default())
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

    fn supervise(self: Arc<Self>, app: AppHandle, data_dir: PathBuf) {
        let mut delay = 1;
        while !self.stopping.load(Ordering::Acquire) {
            let media_dir = app.path().app_cache_dir().ok().map(|p| p.join("wa-media"));
            if let Some(media_dir) = media_dir
                .filter(|p| ensure_private_dir(p).is_ok())
                .filter(|_| ensure_private_dir(&data_dir).is_ok())
            {
                if let Some(binary) = Self::binary() {
                    if let Ok(mut child) = Command::new(binary)
                        .arg("--data-dir")
                        .arg(&data_dir)
                        .arg("--cache-dir")
                        .arg(&media_dir)
                        .stdin(Stdio::piped())
                        .stdout(Stdio::piped())
                        .stderr(Stdio::null())
                        .spawn()
                    {
                        if let Ok(mut active) = self.active.lock() {
                            *active = true;
                        }
                        if let (Some(stdin), Some(stdout)) =
                            (child.stdin.take(), child.stdout.take())
                        {
                            if let Ok(mut slot) = self.stdin.lock() {
                                *slot = Some(stdin);
                                self.stdin_ready.notify_all();
                            }
                            let bridge = self.clone();
                            let app = app.clone();
                            let (control_tx, control_rx) = mpsc::channel();
                            if let Ok(mut control) = self.control.lock() {
                                *control = Some(control_tx.clone());
                            }
                            thread::spawn(move || {
                                bridge.read_output(&app, stdout);
                                let _ = control_tx.send(Control::Closed);
                            });
                            let signal = if self.stopping.load(Ordering::Acquire) {
                                Ok(Control::Stop)
                            } else {
                                control_rx.recv()
                            };
                            let stopping = self.stopping.load(Ordering::Acquire)
                                || matches!(signal, Ok(Control::Stop));
                            if stopping
                                && matches!(
                                    control_rx.recv_timeout(Duration::from_secs(3)),
                                    Ok(Control::Stop)
                                )
                            {
                                let _ = control_rx.recv_timeout(Duration::from_secs(3));
                            }
                            if let Ok(mut control) = self.control.lock() {
                                *control = None;
                            }
                        }
                        let _ = child.kill();
                        let _ = child.wait();
                        if let Ok(mut active) = self.active.lock() {
                            *active = false;
                            self.finished.notify_all();
                        }
                        if let Ok(mut slot) = self.stdin.lock() {
                            *slot = None;
                        }
                    }
                }
            }
            if self.stopping.load(Ordering::Acquire) {
                break;
            }
            let (event, healthy) = self.state.disconnect();
            if healthy {
                delay = 1;
            }
            let _ = app.emit_to("shell", "wa://state", event);
            thread::sleep(Duration::from_secs(delay));
            delay = (delay * 2).min(30);
        }
    }

    fn read_output(&self, app: &AppHandle, stdout: impl Read) {
        let mut reader = BufReader::new(stdout);
        while let Ok(Some(line)) = read_protocol_line(&mut reader) {
            let Some(message) = wa_protocol::parse(&line) else {
                continue;
            };
            if message.event.as_deref() == Some("state")
                && message.data.get("state").and_then(Value::as_str) == Some("logged_out")
            {
                if let Some(failed) =
                    app.try_state::<Arc<crate::services::failed_epochs::FailedEpochs>>()
                {
                    failed.inner().purge_account(None);
                }
            }
            let lock = app.state::<crate::services::lock::LockService>();
            let _ = lock.with_lock_state(|locked| {
                if let Some(event) = message.event.as_deref() {
                    if event == "state"
                        && message.data.get("state").and_then(Value::as_str) == Some("connected")
                    {
                        if let Some(drafts) =
                            app.try_state::<Arc<crate::services::drafts::DraftService>>()
                        {
                            drafts.resume();
                        }
                    }
                    if event == "state"
                        && matches!(
                            message.data.get("state").and_then(Value::as_str),
                            Some("unpaired" | "logged_out")
                        )
                    {
                        if let Some(drafts) =
                            app.try_state::<Arc<crate::services::drafts::DraftService>>()
                        {
                            drafts.reset();
                        }
                        if let Some(voice) = app.try_state::<crate::services::voice::VoiceService>()
                        {
                            voice.cancel();
                        }
                        if let Some(files) =
                            app.try_state::<crate::commands::wa_media::DroppedFiles>()
                        {
                            files.purge();
                        }
                    }
                    if let Some(notifications) =
                        app.try_state::<crate::services::notifications::NotificationService>()
                    {
                        notifications.on_event(event, &message.data, locked);
                    }
                }
                if let Some((topic, data)) = self.state.handle(message, locked) {
                    let _ = app.emit_to("shell", topic, data);
                }
            });
        }
    }

    /// Peticiones en curso; el actualizador espera a que terminen antes de cerrar el sidecar.
    pub fn pending_requests(&self) -> usize {
        self.state.pending_count()
    }

    /// Hay un mensaje, archivo, nota de voz o estado saliendo.
    pub fn sending(&self) -> bool {
        self.sending.load(Ordering::Acquire) > 0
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
            if let Some(gate) = gate {
                gate.written();
            }
            self.state.wait(
                &id,
                recv,
                (if matches!(
                    cmd,
                    "media_download" | "send_media" | "send_voice" | "forward_message"
                ) {
                    Duration::from_secs(180)
                } else if matches!(
                    cmd,
                    "draft_get"
                        | "draft_put"
                        | "draft_delete"
                        | "account_epoch"
                        | "attachment_lookup"
                ) {
                    Duration::from_secs(2)
                } else if cmd == "messages_older" {
                    Duration::from_secs(40)
                } else if matches!(
                    cmd,
                    "status" | "chats_list" | "messages_list" | "messages_around"
                ) {
                    Duration::from_secs(1)
                } else {
                    TIMEOUT
                })
                .min(limit.map_or(Duration::MAX, |value| {
                    value.saturating_sub(started.elapsed())
                })),
            )
        } else {
            self.state.remove(&id);
            Err(BridgeError::Unavailable)
        }
    }

    /// Reinicia el sidecar atascado sin esperar al mutex de stdin.
    pub fn restart_unresponsive(&self) {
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
