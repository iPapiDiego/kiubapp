use super::*;
use crate::services::data_key::{self, DataKey, SystemKeyStore};
use serde_json::{json, Value};
use std::{
    io::BufReader,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::mpsc,
    time::{Duration, Instant},
};
use tauri::Manager;

use super::app_host::AppHost;

/// Almacén inyectable y reacciones de la app; las pruebas usan un host y un llavero falsos.
pub(crate) trait SupervisorHost: Send + Sync + 'static {
    fn emit(&self, topic: &str, payload: Value);
    /// El sidecar ya abrió sus bases cifradas y está listo para atender órdenes.
    fn ready(&self) {}
    /// Reacciones de la app (bloqueo, borradores, avisos); deliver(bloqueada) entrega el mensaje.
    fn observe(&self, _event: Option<&str>, _data: &Value, deliver: &mut dyn FnMut(bool)) {
        deliver(false)
    }
}

pub(crate) struct SupervisorDeps {
    pub store: Arc<dyn data_key::KeyStore>,
    /// Programa y argumentos iniciales; el supervisor añade --data-dir, --cache-dir y --key-fd.
    pub command: Box<dyn Fn() -> Command + Send + Sync>,
    pub host: Arc<dyn SupervisorHost>,
    pub media_dir: PathBuf,
}

/// Error uniforme del reinicio de almacenamiento; nunca incluye rutas ni la clave.
#[derive(Debug, Clone, Copy)]
pub(crate) struct StartOverError;

struct ActiveGuard<'a>(&'a WaBridge);
impl Drop for ActiveGuard<'_> {
    fn drop(&mut self) {
        self.0.finish_active();
    }
}

enum ChildOutcome {
    Failed,
    Ran,
}

impl WaBridge {
    /// Returns the last storage state, or the starting state until the sidecar responds.
    pub fn storage_status(&self) -> Value {
        let status = self
            .storage
            .state
            .lock()
            .ok()
            .and_then(|state| state.clone());
        match status {
            Some(value) => value,
            None => json!({"phase":"starting"}),
        }
    }
    /// Allows one new attempt after an actionable storage error.
    pub fn storage_retry(&self) {
        if let Ok(mut generation) = self.storage.generation.lock() {
            *generation += 1;
            self.storage.retry.notify_all();
        }
    }
    pub(crate) fn start_over_allowed(&self) -> bool {
        matches!(
            self.storage.start_over_code().as_deref(),
            Some("key_missing" | "key_invalid" | "key")
        )
    }
    pub(super) fn supervise(self: Arc<Self>, app: AppHandle, data_dir: PathBuf) {
        let media_dir = match app.path().app_cache_dir() {
            Ok(dir) => dir.join("wa-media"),
            Err(_) => PathBuf::new(),
        };
        let deps = SupervisorDeps {
            store: Arc::new(SystemKeyStore),
            command: Box::new(|| match Self::binary() {
                Some(path) => Command::new(path),
                None => Command::new(""),
            }),
            host: Arc::new(AppHost { app }),
            media_dir,
        };
        self.supervise_with(data_dir, deps);
    }
    /// Bloquea hasta el cierre; lee la clave fuera del hilo principal y no deja procesos huérfanos.
    pub(crate) fn supervise_with(self: Arc<Self>, data_dir: PathBuf, deps: SupervisorDeps) {
        if let Ok(mut slot) = self.data_dir.lock() {
            *slot = Some(data_dir.clone());
        }
        if let Ok(mut slot) = self.key_store.lock() {
            *slot = Some(deps.store.clone());
        }
        let mut delay = 1u64;
        let mut key: Option<DataKey> = None;
        while !self.stopping.load(Ordering::Acquire) {
            if self.finish_pending_set_asides(&data_dir).is_err() {
                if self.stopping.load(Ordering::Acquire) {
                    break;
                }
                self.storage
                    .publish(deps.host.as_ref(), "error", Some("other"));
                self.storage
                    .backoff(&self.stopping, Duration::from_secs(delay), false);
                delay = (delay * 2).min(30);
                continue;
            }
            if key.is_none() {
                match DataKey::load(deps.store.as_ref(), &data_dir) {
                    Ok(value) => {
                        if self.stopping.load(Ordering::Acquire) {
                            break;
                        }
                        self.set_attachments_key(Some(AttachmentsKey::derive(value.as_bytes())));
                        key = Some(value);
                    }
                    Err(error) => {
                        if self.stopping.load(Ordering::Acquire) {
                            break;
                        }
                        let code = error.code();
                        self.storage
                            .publish(deps.host.as_ref(), "key_error", Some(code));
                        if data_key::retries_automatically(code) {
                            self.storage
                                .backoff(&self.stopping, Duration::from_secs(delay), false);
                            delay = (delay * 2).min(30);
                        } else {
                            self.storage.wait_published(&self.stopping);
                        }
                        continue;
                    }
                }
            }
            if self.stopping.load(Ordering::Acquire) {
                break;
            }
            let dirs_ready = ensure_private_dir(&deps.media_dir).is_ok()
                && ensure_private_dir(&data_dir).is_ok();
            let outcome = match (&key, dirs_ready) {
                (Some(value), true) => self.run_child(&deps, &data_dir, value),
                _ => ChildOutcome::Failed,
            };
            if self.stopping.load(Ordering::Acquire) {
                break;
            }
            match outcome {
                ChildOutcome::Failed => {
                    self.storage
                        .publish(deps.host.as_ref(), "error", Some("other"));
                    self.storage
                        .backoff(&self.stopping, Duration::from_secs(delay), false);
                    delay = (delay * 2).min(30);
                }
                ChildOutcome::Ran => {
                    let (event, healthy) = self.state.disconnect();
                    if healthy {
                        delay = 1;
                    }
                    deps.host.emit("wa://state", event);
                    match self.storage.code() {
                        Some(code) if self.storage.should_wait() => {
                            self.storage.wait_published(&self.stopping);
                            if matches!(
                                code.as_str(),
                                "key" | "key_missing" | "key_invalid" | "keyring_unavailable"
                            ) {
                                key = None;
                                self.set_attachments_key(None);
                            }
                        }
                        Some(_) => {
                            self.storage
                                .backoff(&self.stopping, Duration::from_secs(delay), false);
                            delay = (delay * 2).min(30);
                        }
                        None => {
                            self.storage
                                .backoff(&self.stopping, Duration::from_secs(delay), true);
                            delay = (delay * 2).min(30);
                        }
                    }
                }
            }
        }
    }
    fn finish_active(&self) {
        let mut active = match self.active.lock() {
            Ok(guard) => guard,
            Err(poisoned) => poisoned.into_inner(),
        };
        *active = false;
        self.finished.notify_all();
    }
    fn run_child(
        self: &Arc<Self>,
        deps: &SupervisorDeps,
        data_dir: &Path,
        key: &DataKey,
    ) -> ChildOutcome {
        {
            // Mismo orden que start_over (puerta → active) para no lanzar mientras se apartan las bases.
            let _gate = match self.start_over_gate.lock() {
                Ok(guard) => guard,
                Err(poisoned) => poisoned.into_inner(),
            };
            let mut active = match self.active.lock() {
                Ok(guard) => guard,
                Err(poisoned) => poisoned.into_inner(),
            };
            if self.stopping.load(Ordering::Acquire) {
                return ChildOutcome::Failed;
            }
            *active = true;
        }
        let _active = ActiveGuard(self);
        if self.stopping.load(Ordering::Acquire) {
            return ChildOutcome::Failed;
        }
        let mut command = (deps.command)();
        command
            .arg("--data-dir")
            .arg(data_dir)
            .arg("--cache-dir")
            .arg(&deps.media_dir)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        let mut child = match data_key::spawn_with_key(&mut command, key) {
            Ok(child) => child,
            Err(_) => return ChildOutcome::Failed,
        };
        let (stdin, stdout) = match (child.stdin.take(), child.stdout.take()) {
            (Some(stdin), Some(stdout)) => (stdin, stdout),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return ChildOutcome::Failed;
            }
        };
        if let Ok(mut slot) = self.stdin.lock() {
            *slot = Some(stdin);
        }
        self.stdin_ready.notify_all();
        let (control_tx, control_rx) = mpsc::channel();
        if let Ok(mut control) = self.control.lock() {
            *control = Some(control_tx.clone());
        }
        let bridge = Arc::clone(self);
        let host = deps.host.clone();
        let reader = thread::spawn(move || {
            bridge.read_output(host.as_ref(), stdout);
            let _ = control_tx.send(Control::Closed);
        });
        let mut signal = if self.stopping.load(Ordering::Acquire) {
            Ok(Control::Stop)
        } else {
            control_rx.recv()
        };
        loop {
            signal = match signal {
                Ok(Control::Restart) => {
                    if self.logout_started().is_some() && !self.stopping.load(Ordering::Acquire) {
                        control_rx.recv()
                    } else {
                        break;
                    }
                }
                Ok(Control::Stop) => {
                    self.wait_ordered_exit(&control_rx);
                    break;
                }
                Ok(Control::Closed) | Err(_) => break,
            };
        }
        if let Ok(mut control) = self.control.lock() {
            *control = None;
        }
        let _ = child.kill();
        let _ = child.wait();
        let _ = reader.join();
        if let Ok(mut slot) = self.stdin.lock() {
            *slot = None;
        }
        ChildOutcome::Ran
    }
    /// No mata al sidecar mientras un cierre siga avanzando; tope total de 60 s desde su inicio.
    fn wait_ordered_exit(&self, rx: &mpsc::Receiver<Control>) {
        const LOGOUT_CAP: Duration = Duration::from_secs(60);
        const GRACE: Duration = Duration::from_secs(3);
        let Some(started) = self.logout_started() else {
            let deadline = Instant::now() + GRACE;
            loop {
                let now = Instant::now();
                if now >= deadline {
                    return;
                }
                match rx.recv_timeout(deadline - now) {
                    Ok(Control::Closed) => return,
                    Ok(_) => continue,
                    Err(mpsc::RecvTimeoutError::Timeout) => return,
                    Err(mpsc::RecvTimeoutError::Disconnected) => return,
                }
            }
        };
        let deadline = started + LOGOUT_CAP;
        let mut idle: Option<Instant> = None;
        loop {
            let now = Instant::now();
            if now >= deadline {
                return;
            }
            if self.logout_started().is_some() {
                idle = None;
            } else {
                let since = *idle.get_or_insert(now);
                if now.duration_since(since) >= GRACE {
                    return;
                }
            }
            let remaining = deadline.saturating_duration_since(now);
            let step = remaining.min(Duration::from_millis(100));
            match rx.recv_timeout(step) {
                Ok(Control::Closed) => return,
                Ok(_) => continue,
                Err(mpsc::RecvTimeoutError::Timeout) => continue,
                Err(mpsc::RecvTimeoutError::Disconnected) => return,
            }
        }
    }
    fn read_output(&self, host: &dyn SupervisorHost, stdout: impl Read) {
        let mut reader = BufReader::new(stdout);
        let mut handshake = false;
        let mut settled = false;
        while let Ok(Some(line)) = read_protocol_line(&mut reader) {
            let Some(message) = wa_protocol::parse(&line) else {
                continue;
            };
            if message.event.as_deref() == Some("storage_state") {
                let phase = message.data.get("phase").and_then(Value::as_str);
                let code = message.data.get("code").and_then(Value::as_str);
                match (phase, code) {
                    (Some(phase @ ("ready" | "migrating")), None) => {
                        let restore = message
                            .data
                            .get("restore")
                            .and_then(Value::as_str)
                            .filter(|value| matches!(*value, "done" | "failed"));
                        self.storage.publish_restore(
                            host,
                            phase,
                            if phase == "ready" { restore } else { None },
                        );
                        if phase == "ready" {
                            settled = true;
                        }
                    }
                    (
                        Some("error"),
                        Some(
                            code @ ("key" | "no_space" | "backup_failed" | "corrupt" | "conflict"
                            | "busy" | "other"),
                        ),
                    ) => {
                        self.storage.publish(host, "error", Some(code));
                        settled = true;
                    }
                    _ => {
                        self.storage.publish(host, "error", Some("other"));
                        return;
                    }
                }
                handshake = true;
                continue;
            }
            if !handshake {
                self.storage.publish(host, "error", Some("other"));
                return;
            }
            if message.id.is_some() && message.ok.is_some() {
                let mut slot = Some(message);
                let mut deliver = |locked: bool| {
                    if let Some(message) = slot.take() {
                        if let Some((topic, payload)) = self.state.handle(message, locked) {
                            host.emit(topic, payload);
                        }
                    }
                };
                host.observe(None, &Value::Null, &mut deliver);
                continue;
            }
            let Some(event) = message.event.clone() else {
                continue;
            };
            let event_for_observation = event.clone();
            let mut payload = Some((message.v, event, message.data.clone()));
            let mut deliver = |locked: bool| {
                let Some((v, event, data)) = payload.take() else {
                    return;
                };
                let message = wa_protocol::Message {
                    v,
                    id: None,
                    ok: None,
                    error: Value::Null,
                    event: Some(event),
                    data,
                };
                if let Some((topic, payload)) = self.state.handle(message, locked) {
                    host.emit(topic, payload);
                }
            };
            host.observe(Some(&event_for_observation), &message.data, &mut deliver);
        }
        if !settled && !self.stopping.load(Ordering::Acquire) {
            self.storage.publish(host, "error", Some("other"));
        }
    }
}

#[cfg(test)]
#[path = "wa_bridge_process_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "wa_bridge_restart_backup_tests.rs"]
mod restart_backup_tests;
