//! Single, cancellable native voice recorder; audio remains in memory until upload.
mod capture;
mod encoder;
pub mod temporary;
pub mod waveform;
mod worker;

use encoder::EncodedVoice;
use serde::Serialize;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    mpsc::{self, Sender},
    Arc, Mutex,
};
use tauri::{AppHandle, Emitter};

#[derive(Clone, Debug, Serialize)]
/// Recorder state and non-sensitive meter values exposed to the local shell.
pub struct VoiceStatus {
    pub state: &'static str,
    pub elapsed_ms: u64,
    pub level: u8,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<&'static str>,
}
impl Default for VoiceStatus {
    fn default() -> Self {
        Self {
            state: "idle",
            elapsed_ms: 0,
            level: 0,
            error: None,
        }
    }
}

pub(super) enum Control {
    Pause,
    Resume,
    Finish(Sender<Result<EncodedVoice, &'static str>>),
    Cancel,
}
pub(crate) struct PendingVoice {
    pub id: u64,
    chat: String,
    rx: mpsc::Receiver<Result<EncodedVoice, &'static str>>,
}
pub(super) struct Session {
    pub id: u64,
    pub chat: String,
    pub tx: Sender<Control>,
    pub cancelled: Arc<AtomicBool>,
    pub paused: Arc<AtomicBool>,
    pub finishing: Arc<AtomicBool>,
    pub gate: Arc<Mutex<()>>,
    pub temporary: Option<std::path::PathBuf>,
}
pub(super) struct Inner {
    pub status: VoiceStatus,
    pub session: Option<Session>,
    pub next_id: u64,
    pub busy: bool,
    pub visible: bool,
}

/// Manages one recorder. Never stores a frontend-provided filesystem path.
pub struct VoiceService {
    inner: Arc<Mutex<Inner>>,
    emit: Arc<dyn Fn(VoiceStatus) + Send + Sync>,
}
impl VoiceService {
    /// Create a service that emits coalesced status events to the local shell.
    pub fn new(app: AppHandle) -> Self {
        Self::with_emitter(Arc::new(move |status| {
            let _ = app.emit_to("shell", "wa://voice", status);
        }))
    }
    fn with_emitter(emit: Arc<dyn Fn(VoiceStatus) + Send + Sync>) -> Self {
        let (tx, rx) = mpsc::channel::<VoiceStatus>();
        std::thread::spawn(move || {
            use std::time::{Duration, Instant};
            let mut last = Instant::now()
                .checked_sub(Duration::from_millis(100))
                .unwrap_or_else(Instant::now);
            while let Ok(mut status) = rx.recv() {
                let delay = Duration::from_millis(100).saturating_sub(last.elapsed());
                let until = Instant::now() + delay;
                while let Ok(next) =
                    rx.recv_timeout(until.saturating_duration_since(Instant::now()))
                {
                    status = next;
                }
                emit(status);
                last = Instant::now();
            }
        });
        let emit = Arc::new(move |status| {
            let _ = tx.send(status);
        });
        Self {
            inner: Arc::new(Mutex::new(Inner {
                status: VoiceStatus::default(),
                session: None,
                next_id: 0,
                busy: false,
                visible: false,
            })),
            emit,
        }
    }
    /// Return a snapshot without exposing the chat or temporary paths.
    pub fn status(&self) -> Result<VoiceStatus, &'static str> {
        self.inner
            .lock()
            .map(|s| s.status.clone())
            .map_err(|_| "failed")
    }
    /// Start one capture session and bind it to the specified validated chat.
    pub fn start(&self, chat: String) -> Result<VoiceStatus, &'static str> {
        self.start_with(
            chat,
            Box::new(|cancelled, paused| Ok(Box::new(capture::open(cancelled, paused)?))),
            true,
        )
    }
    fn start_with(
        &self,
        chat: String,
        factory: worker::Factory,
        needs_permission: bool,
    ) -> Result<VoiceStatus, &'static str> {
        let mut inner = self.inner.lock().map_err(|_| "failed")?;
        if !inner.visible || inner.busy || inner.status.state != "idle" {
            return Err("failed");
        }
        inner.next_id = inner.next_id.wrapping_add(1);
        let id = inner.next_id;
        let (tx, rx) = mpsc::channel();
        let cancelled = Arc::new(AtomicBool::new(false));
        let paused = Arc::new(AtomicBool::new(false));
        let finishing = Arc::new(AtomicBool::new(false));
        let gate = Arc::new(Mutex::new(()));
        inner.session = Some(Session {
            id,
            chat,
            tx,
            cancelled: cancelled.clone(),
            paused: paused.clone(),
            finishing: finishing.clone(),
            gate: gate.clone(),
            temporary: None,
        });
        inner.busy = true;
        inner.status = VoiceStatus {
            state: "recording",
            ..VoiceStatus::default()
        };
        let status = inner.status.clone();
        let shared = self.inner.clone();
        let emit = self.emit.clone();
        (self.emit)(status.clone());
        let started = std::thread::Builder::new()
            .name("voice-recorder".into())
            .spawn(move || {
                worker::run(
                    worker::Context {
                        id,
                        inner: shared,
                        emit,
                        control: rx,
                        cancelled,
                        paused,
                        finishing,
                        gate,
                    },
                    factory,
                    needs_permission,
                )
            });
        if started.is_err() {
            inner.busy = false;
            inner.session = None;
            inner.status = VoiceStatus {
                error: Some("failed"),
                ..VoiceStatus::default()
            };
            (self.emit)(inner.status.clone());
            return Err("failed");
        }
        Ok(status)
    }
    /// Pause a running capture without exposing audio samples.
    pub fn pause(&self) -> Result<VoiceStatus, &'static str> {
        self.control("recording", "paused", Control::Pause)
    }
    /// Resume a paused capture unless its maximum duration was reached.
    pub fn resume(&self) -> Result<VoiceStatus, &'static str> {
        self.control("paused", "recording", Control::Resume)
    }
    fn control(
        &self,
        expected: &str,
        next: &'static str,
        command: Control,
    ) -> Result<VoiceStatus, &'static str> {
        let mut inner = self.inner.lock().map_err(|_| "failed")?;
        if inner.status.state != expected {
            return Err("failed");
        }
        if next == "recording" && inner.status.error == Some("limit") {
            return Err("limit");
        }
        let session = inner.session.as_ref().ok_or("failed")?;
        session.paused.store(next == "paused", Ordering::Release);
        session.tx.send(command).map_err(|_| "failed")?;
        inner.status.state = next;
        inner.status.level = 0;
        (self.emit)(inner.status.clone());
        Ok(inner.status.clone())
    }
    /// Atomically stop capture and reserve the current session for sending.
    pub(crate) fn begin_finish(&self) -> Result<PendingVoice, &'static str> {
        let mut inner = self.inner.lock().map_err(|_| "failed")?;
        if !matches!(inner.status.state, "recording" | "paused") {
            return Err("failed");
        }
        let session = inner.session.as_ref().ok_or("failed")?;
        let (tx, rx) = mpsc::channel();
        session.paused.store(true, Ordering::Release);
        session.finishing.store(true, Ordering::Release);
        // Serialize against opening or resuming the native stream.
        drop(session.gate.lock().map_err(|_| "failed")?);
        session.tx.send(Control::Finish(tx)).map_err(|_| "failed")?;
        let pending = PendingVoice {
            id: session.id,
            chat: session.chat.clone(),
            rx,
        };
        inner.status.state = "sending";
        inner.status.level = 0;
        inner.status.error = None;
        (self.emit)(inner.status.clone());
        Ok(pending)
    }
    pub(crate) fn finish_pending(
        &self,
        pending: PendingVoice,
    ) -> Result<(u64, String, EncodedVoice), &'static str> {
        let PendingVoice { id, chat, rx } = pending;
        let voice = rx.recv().map_err(|_| "failed")??;
        let inner = self.inner.lock().map_err(|_| "failed")?;
        if inner
            .session
            .as_ref()
            .is_none_or(|s| s.id != id || s.cancelled.load(Ordering::Acquire))
        {
            return Err("failed");
        }
        Ok((id, chat, voice))
    }
    #[cfg(test)]
    fn finish(&self) -> Result<(u64, String, EncodedVoice), &'static str> {
        self.finish_pending(self.begin_finish()?)
    }
    /// Attach a private upload file to the active session for cancellation cleanup.
    pub fn register_temporary(
        &self,
        id: u64,
        path: std::path::PathBuf,
    ) -> Result<(), &'static str> {
        let mut inner = self.inner.lock().map_err(|_| "failed")?;
        let session = inner
            .session
            .as_mut()
            .filter(|s| s.id == id && !s.cancelled.load(Ordering::Acquire))
            .ok_or("failed")?;
        session.temporary = Some(path);
        Ok(())
    }
    /// Complete an upload and return the matching session to idle.
    pub fn sent(&self, id: u64) {
        if let Ok(mut inner) = self.inner.lock() {
            let matches = inner.session.as_ref().is_some_and(|s| s.id == id);
            if matches {
                if let Some(session) = inner.session.take() {
                    if let Some(path) = session.temporary {
                        let _ = std::fs::remove_file(path);
                    }
                }
                inner.status = VoiceStatus::default();
                (self.emit)(inner.status.clone());
            }
        }
    }
    /// Hay una grabación abierta o una nota de voz enviándose.
    pub fn in_use(&self) -> bool {
        self.inner.lock().is_ok_and(|inner| inner.session.is_some())
    }
    /// Cancel on logout, exit or explicit request, including an in-flight send.
    pub fn cancel(&self) {
        if let Ok(mut inner) = self.inner.lock() {
            Self::cancel_locked(&mut inner);
            (self.emit)(inner.status.clone());
        }
    }
    /// Cancel only an active capture (recording/paused); a send in flight keeps running.
    pub fn cancel_capture(&self) {
        if let Ok(mut inner) = self.inner.lock() {
            if Self::cancel_capture_locked(&mut inner) {
                (self.emit)(inner.status.clone());
            }
        }
    }
    /// Track window visibility atomically with starting and stopping capture.
    pub fn set_visible(&self, visible: bool) {
        if let Ok(mut inner) = self.inner.lock() {
            inner.visible = visible;
            if !visible && Self::cancel_capture_locked(&mut inner) {
                (self.emit)(inner.status.clone());
            }
        }
    }
    pub(crate) fn cancel_session(&self, id: u64) {
        if let Ok(mut inner) = self.inner.lock() {
            if inner
                .session
                .as_ref()
                .is_some_and(|session| session.id == id)
            {
                Self::cancel_locked(&mut inner);
                (self.emit)(inner.status.clone());
            }
        }
    }
    /// Cancel the active capture if the shell changes its selected chat.
    pub fn cancel_if_chat_changed(&self, chat: Option<&str>) {
        self.cancel_unless_kept(chat, None);
    }
    /// Cancela la captura si el chat de la grabación ya no está en su panel.
    pub fn cancel_if_scope_changed(&self, active_chat: Option<&str>, voice_chat: Option<&str>) {
        self.cancel_unless_kept(active_chat, voice_chat);
    }
    fn cancel_unless_kept(&self, active_chat: Option<&str>, voice_chat: Option<&str>) {
        if let Ok(mut inner) = self.inner.lock() {
            let changed = inner.session.as_ref().is_some_and(|session| {
                !crate::services::split_input::keeps_voice(&session.chat, active_chat, voice_chat)
            });
            if changed && Self::cancel_capture_locked(&mut inner) {
                (self.emit)(inner.status.clone());
            }
        }
    }
    fn cancel_capture_locked(inner: &mut Inner) -> bool {
        if inner.status.state == "sending" {
            return false;
        }
        Self::cancel_locked(inner);
        true
    }
    fn cancel_locked(inner: &mut Inner) {
        if let Some(session) = inner.session.take() {
            session.cancelled.store(true, Ordering::Release);
            // Wait for any in-progress native stream creation before returning.
            drop(session.gate.lock());
            let _ = session.tx.send(Control::Cancel);
            if let Some(path) = session.temporary {
                let _ = std::fs::remove_file(path);
            }
        }
        inner.status = VoiceStatus::default();
    }
}

#[cfg(test)]
mod tests;
