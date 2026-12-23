//! Notificaciones nativas en Rust, preferencias privadas y contador de no leídos.

use crate::services::cache::ensure_private_dir;
use crate::services::lock::LockService;
use crate::services::notifications_call_delivery::{end_call, show_call};
use crate::services::notifications_calls::{CallEnd, CallNotice};
use crate::services::notifications_rules::{
    notification_text, parse_unread_event, should_notify, summary_text, unread_display, Delivery,
    Grouping, Notice, NotificationText, NotifyContext, TextInput,
};
use crate::services::notifications_system::{self, PendingClick, SystemNotification};
use crate::services::tray::TRAY_ID;
use crate::services::window::MAIN_WINDOW_LABEL;
use crate::utils::error::{AppError, AppResult};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    fs,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc::{self, Receiver, Sender},
        Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager};

/// Preferencias no sensibles de notificaciones, validadas en la frontera IPC.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NotificationPreferences {
    pub enabled: bool,
    pub show_content: bool,
    pub sound: bool,
}
impl Default for NotificationPreferences {
    fn default() -> Self {
        Self {
            enabled: false,
            show_content: false,
            sound: true,
        }
    }
}

/// Indica si las notificaciones nativas están habilitadas en la configuración actual.
pub fn notifications_supported() -> bool {
    cfg!(target_os = "macos") || cfg!(target_os = "linux")
}

fn load_preferences(path: &std::path::Path) -> NotificationPreferences {
    fs::read(path)
        .ok()
        .and_then(|data| serde_json::from_slice(&data).ok())
        .unwrap_or_default()
}

fn save_preferences(path: &std::path::Path, prefs: &NotificationPreferences) -> AppResult<()> {
    let parent = path
        .parent()
        .ok_or_else(|| AppError::Internal("No se pudo guardar la preferencia".into()))?;
    ensure_private_dir(parent)?;
    let bytes = serde_json::to_vec(prefs)
        .map_err(|_| AppError::Internal("No se pudo guardar la preferencia".into()))?;
    let temp = path.with_extension("tmp");
    use std::io::Write;
    let mut options = fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options
        .open(&temp)
        .map_err(|_| AppError::Internal("No se pudo guardar la preferencia".into()))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        file.set_permissions(fs::Permissions::from_mode(0o600))
            .map_err(|_| AppError::Internal("No se pudo guardar la preferencia".into()))?;
    }
    file.write_all(&bytes)
        .and_then(|_| file.sync_all())
        .map_err(|_| AppError::Internal("No se pudo guardar la preferencia".into()))?;
    fs::rename(&temp, path)
        .map_err(|_| AppError::Internal("No se pudo guardar la preferencia".into()))
}

struct Shared {
    prefs: Mutex<NotificationPreferences>,
    active_chat: Mutex<Option<String>>,
    focused: AtomicBool,
}
impl Shared {
    fn focused(&self) -> bool {
        self.focused.load(Ordering::Acquire)
    }

    fn snapshot(&self) -> NotificationPreferences {
        self.prefs
            .lock()
            .map(|prefs| prefs.clone())
            .unwrap_or_default()
    }
}

enum Signal {
    Message { notice: Notice, locked: bool },
    Call { notice: CallNotice, locked: bool },
    CallEnded { end: CallEnd, locked: bool },
    Unread { count: u32 },
    State { state: String },
}

/// Servicio gestionado de notificaciones y contador nativo.
pub struct NotificationService {
    shared: Arc<Shared>,
    path: PathBuf,
    tx: Mutex<Sender<Signal>>,
}

impl NotificationService {
    /// Carga preferencias privadas y arranca el hilo que agrupa y muestra avisos.
    pub fn start(app: AppHandle, path: PathBuf) -> Self {
        let prefs = load_preferences(&path);
        let shared = Arc::new(Shared {
            prefs: Mutex::new(prefs),
            active_chat: Mutex::new(None),
            focused: AtomicBool::new(false),
        });
        let (tx, rx) = mpsc::channel();
        let worker_app = app.clone();
        let worker_shared = Arc::clone(&shared);
        let _ = thread::Builder::new()
            .name("notifications".into())
            .spawn(move || run_worker(worker_app, worker_shared, rx));
        Self {
            shared,
            path,
            tx: Mutex::new(tx),
        }
    }

    /// Procesa eventos del sidecar con el estado de bloqueo leído atómicamente.
    pub fn on_event(&self, event: &str, data: &Value, locked: bool) {
        let signal = match event {
            "message_upsert" => {
                if data.get("live").and_then(Value::as_bool) != Some(true) {
                    return;
                }
                match Notice::from_event(data) {
                    Some(notice) => Signal::Message { notice, locked },
                    None => return,
                }
            }
            "call_incoming" => match CallNotice::from_event(data) {
                Some(notice) => Signal::Call { notice, locked },
                None => return,
            },
            "call_ended" => match CallEnd::from_event(data) {
                Some(end) => Signal::CallEnded { end, locked },
                None => return,
            },
            "unread" => match parse_unread_event(data) {
                Some(count) => Signal::Unread { count },
                None => return,
            },
            "state" => match data.get("state").and_then(Value::as_str) {
                Some(state) => Signal::State {
                    state: state.to_string(),
                },
                None => return,
            },
            _ => return,
        };
        if let Ok(tx) = self.tx.lock() {
            let _ = tx.send(signal);
        }
    }

    pub fn preferences(&self) -> NotificationPreferences {
        self.shared.snapshot()
    }

    pub fn set_active_chat(&self, jid: Option<String>) {
        if let Ok(mut active) = self.shared.active_chat.lock() {
            *active = jid;
        }
    }

    pub fn set_focused(&self, focused: bool) {
        self.shared.focused.store(focused, Ordering::Release);
    }

    /// Aviso de versión instalada, sujeto a los ajustes de avisos.
    pub fn update_ready(&self, app: &AppHandle) {
        let prefs = self.preferences();
        if !prefs.enabled {
            return;
        }
        let text = NotificationText {
            title: "Actualización lista".into(),
            body: "Reinicia WhatsApp cuando quieras para aplicarla.".into(),
        };
        show_notification(app, &prefs, text, None);
    }

    /// Guarda preferencias y pide permiso solo cuando el usuario activa los avisos.
    pub fn set_preferences(
        &self,
        app: &AppHandle,
        next: NotificationPreferences,
    ) -> AppResult<NotificationPreferences> {
        let previous = self.preferences();
        if !previous.enabled && next.enabled {
            notifications_system::request_permission(app);
        }
        save_preferences(&self.path, &next)?;
        if let Ok(mut prefs) = self.shared.prefs.lock() {
            *prefs = next.clone();
        }
        Ok(next)
    }
}

fn now_ms(origin: Instant) -> u64 {
    origin.elapsed().as_millis().min(u128::from(u64::MAX)) as u64
}

fn run_worker(app: AppHandle, shared: Arc<Shared>, rx: Receiver<Signal>) {
    let origin = Instant::now();
    let mut grouping = Grouping::default();
    let mut last_state = String::new();
    loop {
        let now = now_ms(origin);
        let timeout = match grouping.next_due_ms() {
            Some(due) => Duration::from_millis(due.saturating_sub(now)),
            None => Duration::from_secs(60),
        };
        let signal = match rx.recv_timeout(timeout) {
            Ok(signal) => Some(signal),
            Err(mpsc::RecvTimeoutError::Timeout) => None,
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        };
        let now = now_ms(origin);
        if let Some(signal) = signal {
            handle_signal(&app, &shared, &mut grouping, &mut last_state, now, signal);
        }
        for delivery in grouping.flush(now) {
            deliver(&app, &shared, delivery);
        }
    }
}

fn handle_signal(
    app: &AppHandle,
    shared: &Shared,
    grouping: &mut Grouping,
    last_state: &mut String,
    now: u64,
    signal: Signal,
) {
    match signal {
        Signal::State { state } => {
            if state == "connected" {
                if last_state.as_str() != "connected" {
                    grouping.on_reconnected(now);
                }
            } else if state == "unpaired" || state == "logged_out" {
                grouping.reset();
                if let Some(pending) = app.try_state::<PendingClick>() {
                    pending.clear();
                }
                if let Ok(mut active) = shared.active_chat.lock() {
                    *active = None;
                }
            }
            *last_state = state;
        }
        Signal::Unread { count } => apply_unread(app, count),
        Signal::Call { notice, locked } => {
            show_call(app, &shared.snapshot(), shared.focused(), &notice, locked)
        }
        Signal::CallEnded { end, locked } => {
            end_call(app, &shared.snapshot(), shared.focused(), &end, locked)
        }
        Signal::Message { notice, locked } => {
            let prefs = shared.snapshot();
            let active = shared
                .active_chat
                .lock()
                .ok()
                .and_then(|value| value.clone());
            let ctx = NotifyContext {
                enabled: prefs.enabled,
                active_chat: active.as_deref(),
                window_focused: shared.focused.load(Ordering::Acquire),
                locked,
            };
            if !should_notify(&notice, &ctx) {
                return;
            }
            for delivery in grouping.push(now, notice) {
                deliver(app, shared, delivery);
            }
        }
    }
}

fn deliver(app: &AppHandle, shared: &Shared, delivery: Delivery) {
    let prefs = shared.snapshot();
    if !prefs.enabled {
        return;
    }
    let locked = app
        .try_state::<LockService>()
        .and_then(|service| service.status().ok())
        .map(|status| status.locked)
        .unwrap_or(true);
    let (text, chat_jid) = match delivery {
        Delivery::Chat { notice, count } => (
            notification_text(&TextInput {
                show_content: prefs.show_content,
                locked,
                chat_name: &notice.chat_name,
                chat_kind: &notice.chat_kind,
                sender_name: &notice.sender_name,
                content: &notice.content,
                count,
            }),
            Some(notice.chat_jid.clone()),
        ),
        Delivery::Burst { count } => (summary_text(count), None),
    };
    show_notification(app, &prefs, text, chat_jid);
}

fn show_notification(
    app: &AppHandle,
    prefs: &NotificationPreferences,
    text: NotificationText,
    chat_jid: Option<String>,
) {
    let notification = SystemNotification {
        title: text.title,
        body: text.body,
        sound: prefs.sound,
        chat_jid,
    };
    if notifications_system::show(app, &notification).is_err() {
        eprintln!("No se pudo mostrar la notificación");
    }
}

/// Actualiza el badge del Dock/lanzador y el tooltip de la bandeja con el total del sidecar.
pub fn apply_unread(app: &AppHandle, count: u32) {
    let display = unread_display(count);
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let _ = tray.set_tooltip(Some(display.tooltip));
    }
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    if let Some(window) = app.get_window(MAIN_WINDOW_LABEL) {
        let _ = window.set_badge_count(display.badge);
    }
}

#[cfg(test)]
#[path = "notifications_prefs_tests.rs"]
mod prefs_tests;
