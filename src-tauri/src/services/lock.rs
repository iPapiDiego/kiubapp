//! PIN local opcional, preferencias privadas y estado de intentos persistente.
mod away;
#[cfg(test)]
mod away_tests;
mod keyring;
mod pin_state;
pub(super) mod privacy;
mod storage;

use crate::utils::error::{AppError, AppResult};
use argon2::{
    password_hash::{rand_core::OsRng, PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Argon2,
};
use away::Away;
use keyring::{KeyringStore, PinStore};
use serde::Serialize;
#[cfg(test)]
use std::fs;
#[cfg(test)]
use std::time::UNIX_EPOCH;
use std::{
    path::PathBuf,
    sync::{Mutex, OnceLock},
    time::{Duration, Instant, SystemTime},
};
use storage::{read_state, retry_deadline, unix_seconds, write_state, Preferences, StoredState};
use tauri::{AppHandle, Emitter, Manager};

/// Estado no sensible expuesto a la futura interfaz local.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LockStatus {
    pub enabled: bool,
    pub locked: bool,
    pub timeout_minutes: u32,
    pub retry_after_seconds: u64,
    pub keyring_unavailable: bool,
}
struct Inner {
    prefs: Preferences,
    locked: bool,
    failures: u32,
    retry_at: Option<Instant>,
    unfocused_at: Option<Away>,
}
/// Acceso sincronizado al estado, llavero y preferencias.
pub struct LockService {
    path: PathBuf,
    store: Box<dyn PinStore>,
    inner: Mutex<Inner>,
}
fn valid_pin(pin: &str) -> bool {
    (4..=8).contains(&pin.len()) && pin.bytes().all(|b| b.is_ascii_digit())
}
fn hash_pin(pin: &str) -> AppResult<String> {
    Argon2::default()
        .hash_password(pin.as_bytes(), &SaltString::generate(&mut OsRng))
        .map(|h| h.to_string())
        .map_err(|_| AppError::LockError)
}
fn verify_pin(pin: &str, hash: &str) -> bool {
    PasswordHash::new(hash).ok().is_some_and(|parsed| {
        Argon2::default()
            .verify_password(pin.as_bytes(), &parsed)
            .is_ok()
    })
}
fn wait_seconds(failures: u32) -> u64 {
    if failures < 5 {
        0
    } else {
        30u64.saturating_mul(1u64 << (failures - 5).min(16))
    }
}
// La aplicación tiene una sola instancia y, por tanto, un solo temporizador de foco.
static FOCUS_TIMER: OnceLock<Mutex<Option<tauri::async_runtime::JoinHandle<()>>>> = OnceLock::new();

impl LockService {
    /// Crea el servicio aunque el llavero no esté disponible (fail-closed).
    pub fn new(path: PathBuf) -> Self {
        pin_state::mark_fresh_install(&path);
        match Self::with_store(path.clone(), Box::new(KeyringStore::new())) {
            Ok(service) => service,
            Err(_) => Self {
                path,
                store: Box::new(KeyringStore::unavailable()),
                inner: Mutex::new(Inner {
                    prefs: Preferences::default(),
                    locked: true,
                    failures: 0,
                    retry_at: None,
                    unfocused_at: None,
                }),
            },
        }
    }

    fn with_store(path: PathBuf, store: Box<dyn PinStore>) -> AppResult<Self> {
        let has_pin = store.exists().ok();
        let mut stored = read_state(&path);
        if let Some(found) = has_pin {
            pin_state::remember(&path, &mut stored, found);
        }
        let now = unix_seconds()?;
        let (_, retry_at) = retry_deadline(stored.retry_until, now)?;
        let enabled = has_pin.unwrap_or(false);
        let locked = has_pin.unwrap_or_else(|| pin_state::locked_without_keyring(stored.has_pin));
        Ok(Self {
            path,
            store,
            inner: Mutex::new(Inner {
                locked,
                prefs: Preferences {
                    enabled,
                    timeout_minutes: stored.timeout_minutes,
                },
                failures: stored.failures,
                retry_at,
                unfocused_at: None,
            }),
        })
    }
    fn save(&self, inner: &Inner) -> AppResult<()> {
        let retry_until = match inner.retry_at {
            Some(at) if at > Instant::now() => {
                let remaining = at.saturating_duration_since(Instant::now());
                let deadline = std::time::SystemTime::now()
                    .checked_add(remaining)
                    .ok_or(AppError::LockError)?
                    .duration_since(std::time::UNIX_EPOCH)
                    .map_err(|_| AppError::LockError)?;
                Some(
                    deadline
                        .as_secs()
                        .saturating_add(u64::from(deadline.subsec_nanos() > 0)),
                )
            }
            _ => None,
        };
        let stored = StoredState {
            timeout_minutes: inner.prefs.timeout_minutes,
            failures: inner.failures,
            retry_until,
            has_pin: self.known_pin(inner.prefs.enabled),
        };
        write_state(&self.path, &stored)
    }
    fn status_inner(inner: &Inner) -> LockStatus {
        LockStatus {
            enabled: inner.prefs.enabled,
            locked: inner.locked,
            timeout_minutes: inner.prefs.timeout_minutes,
            retry_after_seconds: inner
                .retry_at
                .map(|at| {
                    let remaining = at.saturating_duration_since(Instant::now());
                    remaining.as_secs() + u64::from(remaining.subsec_nanos() > 0)
                })
                .unwrap_or(0),
            keyring_unavailable: false,
        }
    }
    fn current_status(&self, inner: &Inner) -> LockStatus {
        let mut status = Self::status_inner(inner);
        status.keyring_unavailable = self.store.is_unavailable();
        status
    }
    /// Devuelve el estado sin exponer credenciales.
    pub fn status(&self) -> AppResult<LockStatus> {
        self.inner
            .lock()
            .map(|i| self.current_status(&i))
            .map_err(|_| AppError::LockError)
    }
    /// Reintenta acceder al llavero sin bucles automáticos; si no está disponible sigue bloqueado.
    pub fn retry(&self) -> AppResult<LockStatus> {
        self.retry_with(|| {})
    }

    /// Recheck the keyring after stopping any capture before the lock state changes.
    pub(crate) fn retry_with_app(&self, app: &AppHandle) -> AppResult<LockStatus> {
        let result = self.retry_with(|| {
            if let Some(voice) = app.try_state::<crate::services::voice::VoiceService>() {
                voice.cancel_capture();
            }
        });
        if result.as_ref().is_ok_and(|status| status.locked) {
            flush_drafts(app);
        }
        result
    }

    fn retry_with(&self, before_change: impl FnOnce()) -> AppResult<LockStatus> {
        let mut inner = self.inner.lock().map_err(|_| AppError::LockError)?;
        before_change();
        let mut stored = read_state(&self.path);
        let now = unix_seconds()?;
        let (_, retry_at) = retry_deadline(stored.retry_until, now)?;
        match self.store.exists() {
            Ok(enabled) => {
                pin_state::remember(&self.path, &mut stored, enabled);
                inner.prefs.enabled = enabled;
                inner.prefs.timeout_minutes = stored.timeout_minutes;
                inner.failures = stored.failures;
                inner.retry_at = retry_at;
                inner.unfocused_at = None;
                inner.locked = enabled;
            }
            Err(_) => {
                inner.prefs.enabled = false;
                inner.locked = pin_state::locked_without_keyring(stored.has_pin);
                inner.unfocused_at = None;
            }
        }
        Ok(self.current_status(&inner))
    }
    /// Ejecuta una operación sensible mientras el estado de bloqueo no puede cambiar.
    pub(crate) fn with_lock_state<T>(&self, action: impl FnOnce(bool) -> T) -> AppResult<T> {
        let inner = self.inner.lock().map_err(|_| AppError::LockError)?;
        Ok(action(inner.locked))
    }
    fn authenticate(&self, inner: &mut Inner, pin: &str) -> AppResult<()> {
        if inner.retry_at.is_some_and(|at| Instant::now() < at) {
            return Err(AppError::LockError);
        }
        if !inner.prefs.enabled {
            return Err(AppError::LockError);
        }
        let hash = self.store.get()?;
        if !valid_pin(pin) || !verify_pin(pin, &hash) {
            inner.failures = inner.failures.saturating_add(1);
            let delay = wait_seconds(inner.failures);
            if delay > 0 {
                inner.retry_at = Some(Instant::now() + Duration::from_secs(delay));
            }
            return Err(AppError::LockError);
        }
        inner.failures = 0;
        inner.retry_at = None;
        Ok(())
    }
    fn authenticate_and_save(&self, inner: &mut Inner, pin: &str) -> AppResult<()> {
        let result = self.authenticate(inner, pin);
        self.save(inner)?;
        result
    }
    /// Aplica una operación validada y sincroniza la visibilidad de la ventana.
    pub fn apply(&self, app: &AppHandle, operation: Operation) -> AppResult<LockStatus> {
        let mut inner = self.inner.lock().map_err(|_| AppError::LockError)?;
        let was_locked = inner.locked;
        if self.store.is_unavailable() {
            return Err(AppError::LockError);
        }
        let mut reschedule = false;
        match operation {
            Operation::Enable(pin) => {
                if inner.prefs.enabled || !valid_pin(&pin) {
                    return Err(AppError::LockError);
                }
                self.enable(&mut inner, &pin)?;
                reschedule = inner.unfocused_at.is_some();
            }
            Operation::Change(old, new) => {
                if !valid_pin(&new) {
                    return Err(AppError::LockError);
                }
                self.authenticate_and_save(&mut inner, &old)?;
                self.store.set(&hash_pin(&new)?)?;
            }
            Operation::Disable(pin) => {
                self.authenticate_and_save(&mut inner, &pin)?;
                self.store.delete()?;
                inner.prefs.enabled = false;
                inner.locked = false;
                self.save(&inner)?;
            }
            Operation::Unlock(pin) => {
                self.authenticate_and_save(&mut inner, &pin)?;
                inner.locked = false;
                inner.unfocused_at = None;
            }
            Operation::Lock => {
                if inner.prefs.enabled {
                    if let Some(voice) = app.try_state::<crate::services::voice::VoiceService>() {
                        voice.cancel_capture();
                    }
                    inner.locked = true;
                    flush_drafts(app);
                    retract_notices(app);
                }
            }
            Operation::Timeout(minutes) => {
                if !(1..=1440).contains(&minutes) {
                    return Err(AppError::LockError);
                }
                let previous = inner.prefs.timeout_minutes;
                inner.prefs.timeout_minutes = minutes;
                if self.save(&inner).is_err() {
                    inner.prefs.timeout_minutes = previous;
                    return Err(AppError::LockError);
                }
                reschedule = inner.unfocused_at.is_some();
            }
        }
        if !was_locked && inner.locked {
            privacy::notify(app);
        }
        if inner.locked {
            if let Some(voice) = app.try_state::<crate::services::voice::VoiceService>() {
                voice.cancel_capture();
            }
        }
        crate::services::shell::sync_visibility(app, inner.locked)?;
        let status = self.current_status(&inner);
        let _ = app.emit("app-lock-changed", &status);
        if reschedule {
            Self::reschedule_timer(&mut inner, app.clone(), false);
        }
        Ok(status)
    }
    /// Cancela el temporizador anterior y programa uno por pérdida de foco.
    pub fn focus_changed(&self, app: AppHandle, focused: bool) {
        let Ok(mut inner) = self.inner.lock() else {
            return;
        };
        // Un segundo aviso de pérdida de foco no reinicia la cuenta.
        if !focused && inner.unfocused_at.is_some() {
            return;
        }
        let expired = focused && Self::away_expired(&inner, Instant::now(), SystemTime::now());
        Self::reschedule_timer(&mut inner, app.clone(), focused);
        drop(inner);
        if expired {
            let _ = self.apply(&app, Operation::Lock);
        }
    }

    /// El plazo venció fuera de la ventana aunque el temporizador no llegara a saltar.
    fn away_expired(inner: &Inner, now: Instant, wall: SystemTime) -> bool {
        let delay = Duration::from_secs(u64::from(inner.prefs.timeout_minutes) * 60);
        inner.prefs.enabled
            && !inner.locked
            && inner
                .unfocused_at
                .is_some_and(|away| away.expired(delay, now, wall))
    }

    fn reschedule_timer(inner: &mut Inner, app: AppHandle, focused: bool) {
        let timer = FOCUS_TIMER.get_or_init(|| Mutex::new(None));
        let Ok(mut timer) = timer.lock() else {
            return;
        };
        if let Some(previous) = timer.take() {
            previous.abort();
        }
        if focused {
            inner.unfocused_at = None;
            return;
        }
        let start = Away::now();
        inner.unfocused_at = Some(start);
        let delay = Duration::from_secs(u64::from(inner.prefs.timeout_minutes) * 60);
        *timer = Some(tauri::async_runtime::spawn(async move {
            tokio::time::sleep(delay).await;
            let state = app.state::<LockService>();
            let Ok(mut inner) = state.inner.lock() else {
                return;
            };
            if inner.prefs.enabled
                && !inner.locked
                && inner.unfocused_at == Some(start)
                && start.at.elapsed()
                    >= Duration::from_secs(u64::from(inner.prefs.timeout_minutes) * 60)
            {
                if let Some(voice) = app.try_state::<crate::services::voice::VoiceService>() {
                    voice.cancel_capture();
                }
                inner.locked = true;
                privacy::notify(&app);
                flush_drafts(&app);
                retract_notices(&app);
                let _ = crate::services::shell::sync_visibility(&app, true);
                let status = state.current_status(&inner);
                let _ = app.emit("app-lock-changed", status);
            }
        }));
    }
}
fn flush_drafts(app: &AppHandle) {
    if let (Some(drafts), Some(bridge)) = (
        app.try_state::<std::sync::Arc<crate::services::drafts::DraftService>>(),
        app.try_state::<std::sync::Arc<crate::services::wa_bridge::WaBridge>>(),
    ) {
        drafts.inner().flush_background(bridge.inner().clone());
    }
}

/// Los avisos ya entregados llevan nombre, texto o foto: fuera al bloquear.
fn retract_notices(app: &AppHandle) {
    if let Some(notifications) =
        app.try_state::<crate::services::notifications::NotificationService>()
    {
        notifications.retract();
    }
}

/// Operaciones admitidas desde ventanas locales confiables.
pub enum Operation {
    Enable(String),
    Change(String, String),
    Disable(String),
    Unlock(String),
    Lock,
    Timeout(u32),
}

#[cfg(test)]
mod tests {
    use super::*;
    struct MemoryStore(Mutex<Option<String>>);
    impl PinStore for MemoryStore {
        fn get(&self) -> AppResult<String> {
            self.0
                .lock()
                .map_err(|_| AppError::LockError)?
                .clone()
                .ok_or(AppError::LockError)
        }
        fn set(&self, value: &str) -> AppResult<()> {
            *self.0.lock().map_err(|_| AppError::LockError)? = Some(value.into());
            Ok(())
        }
        fn delete(&self) -> AppResult<()> {
            *self.0.lock().map_err(|_| AppError::LockError)? = None;
            Ok(())
        }
    }
    #[test]
    fn validation_and_backoff() {
        assert!(valid_pin("1234"));
        assert!(valid_pin("12345678"));
        assert!(!valid_pin("123"));
        assert!(!valid_pin("123456789"));
        assert!(!valid_pin("１２３４"));
        assert_eq!(wait_seconds(4), 0);
        assert_eq!(wait_seconds(5), 30);
        assert_eq!(wait_seconds(6), 60);
    }
    #[test]
    fn authentication_limits_attempts_and_resets_after_success() {
        let hash = hash_pin("1234").unwrap();
        let store = MemoryStore(Mutex::new(Some(hash)));
        let service = LockService {
            path: PathBuf::new(),
            store: Box::new(store),
            inner: Mutex::new(Inner {
                prefs: Preferences {
                    enabled: true,
                    timeout_minutes: 5,
                },
                locked: true,
                failures: 0,
                retry_at: None,
                unfocused_at: None,
            }),
        };
        let mut state = service.inner.lock().unwrap();
        for _ in 0..5 {
            assert!(service.authenticate(&mut state, "4321").is_err());
        }
        assert!(service.authenticate(&mut state, "1234").is_err());
        state.retry_at = Some(Instant::now() - Duration::from_secs(1));
        assert!(service.authenticate(&mut state, "1234").is_ok());
        assert_eq!(state.failures, 0);
        assert!(state.retry_at.is_none());
    }
    #[test]
    fn hash_and_memory_store() {
        let store = MemoryStore(Mutex::new(None));
        let hash = hash_pin("1234").unwrap();
        assert_ne!(hash, hash_pin("1234").unwrap());
        store.set(&hash).unwrap();
        assert!(verify_pin("1234", &store.get().unwrap()));
        assert!(!verify_pin("4321", &hash));
        store.delete().unwrap();
        assert!(store.get().is_err());
    }
}

#[cfg(test)]
#[path = "lock_persistence_tests.rs"]
mod persistence_tests;

#[cfg(test)]
#[path = "lock_availability_tests.rs"]
mod availability_tests;
