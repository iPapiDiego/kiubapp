//! Notificaciones nativas en Rust, preferencias privadas y contador de no leídos.

use crate::services::cache::ensure_private_dir;
use crate::services::notification_delivery as delivery;
use crate::services::notification_details::{self as details, Kind, NotificationDetails};
use crate::services::notification_events::{MessageExtras, ReactionNotice, StatusNotice};
use crate::services::notification_player::Player;
use crate::services::notification_retract as retraction;
use crate::services::notification_sounds::SoundLibrary;
use crate::services::notification_state::Shared;
use crate::services::notification_worker::{plain, run_worker, Signal};
use crate::services::notifications_calls::{CallEnd, CallNotice};
use crate::services::notifications_rules::{
    parse_unread_event, unread_display, Notice, NotificationText,
};
use crate::services::notifications_system;
use crate::services::tray::TRAY_ID;
use crate::services::window::MAIN_WINDOW_LABEL;
use crate::utils::error::{AppError, AppResult};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    fs,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        mpsc::{self, Sender},
        Arc, Mutex,
    },
    thread,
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

/// Lee el modo presentación privado; ilegible o dañado se trata como activo.
fn load_presentation(path: &std::path::Path) -> bool {
    match fs::read(path) {
        Ok(data) => serde_json::from_slice::<serde_json::Value>(&data)
            .ok()
            .and_then(|value| value.get("active").and_then(Value::as_bool))
            .unwrap_or(true),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => false,
        Err(_) => true,
    }
}

/// Guarda el modo presentación de forma atómica y privada junto a los avisos.
fn save_presentation(path: &std::path::Path, active: bool) -> AppResult<()> {
    let failed = || AppError::Internal("No se pudo guardar el modo presentación".into());
    let parent = path.parent().ok_or_else(failed)?;
    ensure_private_dir(parent)?;
    let bytes =
        serde_json::to_vec(&serde_json::json!({ "active": active })).map_err(|_| failed())?;
    let temp = path.with_extension("tmp");
    let saved = details::write_private(&temp, &bytes).and_then(|_| fs::rename(&temp, path));
    if saved.is_err() {
        let _ = fs::remove_file(&temp);
        return Err(failed());
    }
    Ok(())
}

/// Servicio gestionado de notificaciones y contador nativo.
pub struct NotificationService {
    shared: Arc<Shared>,
    path: PathBuf,
    details_path: PathBuf,
    tx: Mutex<Sender<Signal>>,
    /// Serializa las órdenes del modo presentación que corren en `spawn_blocking`.
    presentation_lock: Mutex<()>,
    /// Reparte números de revisión crecientes a cada orden del modo presentación.
    presentation_sequence: AtomicU64,
    /// Última revisión aplicada; las órdenes más viejas se descartan.
    presentation_applied: AtomicU64,
}

impl NotificationService {
    /// Carga preferencias privadas y arranca el hilo que agrupa y muestra avisos.
    pub fn start(app: AppHandle, path: PathBuf) -> Self {
        let upgraded = path.exists();
        let data_dir = path.parent().map(PathBuf::from).unwrap_or_default();
        let details_path = path.with_file_name("notification-details.json");
        // Antes de arrancar el hilo de avisos: ninguno puede salir con datos.
        let initial_presentation = load_presentation(&path.with_file_name("presentation.json"));
        let shared = Arc::new(Shared {
            prefs: Mutex::new(load_preferences(&path)),
            details: Mutex::new(details::load(&details_path, upgraded)),
            active_chat: Mutex::new(None),
            focused: AtomicBool::new(false),
            library: SoundLibrary::new(&data_dir),
            data_dir,
            ringer: Player::default(),
            effects: Player::default(),
            presentation: AtomicBool::new(false),
        });
        shared.set_presentation(initial_presentation);
        // Fotos que quedaron de una sesión anterior.
        let _ = fs::remove_dir_all(shared.photo_dir());
        if initial_presentation {
            retraction::retract(&shared);
        }
        let (tx, rx) = mpsc::channel();
        let worker_app = app.clone();
        let worker_shared = Arc::clone(&shared);
        let _ = thread::Builder::new()
            .name("notifications".into())
            .spawn(move || run_worker(worker_app, worker_shared, rx));
        Self {
            shared,
            path,
            details_path,
            tx: Mutex::new(tx),
            presentation_lock: Mutex::new(()),
            presentation_sequence: AtomicU64::new(0),
            presentation_applied: AtomicU64::new(0),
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
                    Some(notice) => Signal::Message {
                        notice,
                        extras: MessageExtras::from_event(data),
                        locked,
                    },
                    None => return,
                }
            }
            "reaction_notice" => match ReactionNotice::from_event(data) {
                Some(notice) => Signal::Reaction(notice),
                None => return,
            },
            "status_notice" => match StatusNotice::from_event(data) {
                Some(notice) => Signal::Status(notice),
                None => return,
            },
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
        self.shared.prefs()
    }

    pub fn details(&self) -> NotificationDetails {
        self.shared.details()
    }

    /// Modo presentación almacenado en Rust.
    pub fn presentation(&self) -> bool {
        self.shared.presentation()
    }

    /// Siguiente número de revisión para las órdenes del comando de presentación.
    pub(crate) fn next_presentation_sequence(&self) -> u64 {
        self.presentation_sequence.fetch_add(1, Ordering::AcqRel) + 1
    }

    /// Aplica una orden del modo presentación en orden de revisión: las que llegan
    /// tarde con un número viejo se descartan para que el apagado lento no gane a
    /// la reactivación posterior.
    pub(crate) fn set_presentation_ordered(&self, active: bool, sequence: u64) -> AppResult<bool> {
        let _guard = self
            .presentation_lock
            .lock()
            .map_err(|_| AppError::Internal("No se pudo guardar el modo presentación".into()))?;
        if sequence <= self.presentation_applied.load(Ordering::Acquire) {
            return Ok(self.presentation());
        }
        let result = self.set_presentation(active);
        // La orden queda vista aunque falle el disco: no debe resucitar una más vieja.
        self.presentation_applied
            .fetch_max(sequence, Ordering::AcqRel);
        result
    }

    /// Aplica el modo presentación. Al activar manda la memoria (y la retirada de
    /// avisos) aunque el disco falle; al apagar manda el disco antes que la memoria.
    pub fn set_presentation(&self, active: bool) -> AppResult<bool> {
        let path = self.path.with_file_name("presentation.json");
        if active {
            // Primero memoria y retirada: si el disco falla, sigue activo.
            self.shared.set_presentation(true);
            self.retract();
            save_presentation(&path, true)?;
        } else {
            // Primero disco: si falla, sigue activo en memoria.
            save_presentation(&path, false)?;
            self.shared.set_presentation(false);
        }
        Ok(active)
    }

    pub(crate) fn shared(&self) -> &Shared {
        &self.shared
    }

    /// Cambia los ajustes por tipo, los valida y los guarda.
    pub fn update_details(
        &self,
        change: impl FnOnce(&mut NotificationDetails),
    ) -> AppResult<NotificationDetails> {
        let mut current = self
            .shared
            .details
            .lock()
            .map_err(|_| AppError::Internal("No se pudo guardar la preferencia".into()))?;
        let mut next = current.clone();
        change(&mut next);
        let next = next.sanitized();
        details::save(&self.details_path, &next)?;
        *current = next.clone();
        drop(current);
        #[cfg(target_os = "macos")]
        crate::platform::prune_notification_sounds(&self.sounds_in_use(&next));
        if !delivery::allowed(&self.shared, Kind::Calls) {
            self.shared.ringer.stop_all();
        }
        Ok(next)
    }

    /// Archivos de los sonidos elegidos en algún ajuste.
    #[cfg(target_os = "macos")]
    fn sounds_in_use(&self, current: &NotificationDetails) -> Vec<(String, PathBuf)> {
        let mut choices: Vec<(&str, Kind)> = Kind::ALL
            .iter()
            .map(|kind| (current.setting(*kind).sound.as_str(), *kind))
            .collect();
        choices.extend(
            current
                .chat_sounds
                .values()
                .map(|c| (c.as_str(), Kind::Direct)),
        );
        choices
            .into_iter()
            .filter_map(|(choice, kind)| self.shared.library.resolve(choice, kind, &current.custom))
            .map(|sound| (sound.key, sound.path))
            .collect()
    }

    /// Corta al momento el tono de una llamada concreta.
    pub fn stop_ringing(&self, call_id: &str) {
        self.shared
            .ringer
            .stop(&crate::services::notifications_calls::notification_id(
                call_id,
            ));
    }

    /// Retira lo ya entregado. Va por el hilo de avisos, detrás de cualquier entrega en
    /// curso; no consulta el bloqueo, así que se puede llamar con su cerrojo tomado.
    pub fn retract(&self) {
        if let Ok(tx) = self.tx.lock() {
            let _ = tx.send(Signal::Retract);
        }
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
        let text = NotificationText {
            title: "Actualización lista".into(),
            body: format!(
                "Reinicia {} cuando quieras para aplicarla.",
                crate::services::identity::app_name()
            ),
        };
        delivery::send(app, &self.shared, plain(Kind::Update, text, None));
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
        if !next.enabled || !next.sound {
            self.shared.ringer.stop_all();
        }
        if retraction::hides_content(&previous, &next) {
            self.retract();
        }
        Ok(next)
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

#[cfg(test)]
#[path = "notifications_presentation_tests.rs"]
mod presentation_tests;
