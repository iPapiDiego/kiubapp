//! PIN local opcional, preferencias privadas y estado de intentos persistente.
use crate::services::cache::ensure_private_dir;
use crate::utils::error::{AppError, AppResult};
use argon2::{
    password_hash::{rand_core::OsRng, PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Argon2,
};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::PathBuf,
    sync::{Mutex, OnceLock},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter, Manager};

const SERVICE: &str = "com.whatsapp-app.desktop";
const ACCOUNT: &str = "local-pin";

trait PinStore: Send + Sync {
    fn get(&self) -> AppResult<String>;
    fn exists(&self) -> AppResult<bool> {
        self.get().map(|_| true)
    }
    fn set(&self, hash: &str) -> AppResult<()>;
    fn delete(&self) -> AppResult<()>;
}
struct KeyringStore;
impl KeyringStore {
    fn entry() -> AppResult<keyring::Entry> {
        keyring::Entry::new(SERVICE, ACCOUNT).map_err(|_| AppError::LockError)
    }
}
impl PinStore for KeyringStore {
    fn get(&self) -> AppResult<String> {
        Self::entry()?
            .get_password()
            .map_err(|_| AppError::LockError)
    }
    fn exists(&self) -> AppResult<bool> {
        match Self::entry()?.get_password() {
            Ok(_) => Ok(true),
            Err(keyring::Error::NoEntry) => Ok(false),
            Err(_) => Err(AppError::LockError),
        }
    }
    fn set(&self, hash: &str) -> AppResult<()> {
        Self::entry()?
            .set_password(hash)
            .map_err(|_| AppError::LockError)
    }
    fn delete(&self) -> AppResult<()> {
        match Self::entry()?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err(AppError::LockError),
        }
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Preferences {
    enabled: bool,
    timeout_minutes: u32,
}
impl Default for Preferences {
    fn default() -> Self {
        Self {
            enabled: false,
            timeout_minutes: 5,
        }
    }
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StoredState {
    timeout_minutes: u32,
    #[serde(default)]
    failures: u32,
    #[serde(default)]
    retry_until: Option<u64>,
}

impl Default for StoredState {
    fn default() -> Self {
        Self {
            timeout_minutes: 5,
            failures: 0,
            retry_until: None,
        }
    }
}

/// Estado no sensible expuesto a la futura interfaz local.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LockStatus {
    pub enabled: bool,
    pub locked: bool,
    pub timeout_minutes: u32,
    pub retry_after_seconds: u64,
}
struct Inner {
    prefs: Preferences,
    locked: bool,
    failures: u32,
    retry_at: Option<Instant>,
    unfocused_at: Option<Instant>,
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
fn unix_seconds() -> AppResult<u64> {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|value| value.as_secs())
        .map_err(|_| AppError::LockError)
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
    /// Consulta el llavero antes de crear o mostrar la ventana remota.
    pub fn new(path: PathBuf) -> AppResult<Self> {
        Self::with_store(path, Box::new(KeyringStore))
    }

    fn with_store(path: PathBuf, store: Box<dyn PinStore>) -> AppResult<Self> {
        let enabled = store.exists()?;
        let stored = match fs::read(&path) {
            Ok(data) => match serde_json::from_slice::<StoredState>(&data) {
                Ok(value) if (1..=1440).contains(&value.timeout_minutes) => value,
                _ => {
                    eprintln!("No se pudieron leer las preferencias de bloqueo; se usarán valores predeterminados");
                    StoredState::default()
                }
            },
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => StoredState::default(),
            Err(_) => {
                eprintln!("No se pudieron leer las preferencias de bloqueo; se usarán valores predeterminados");
                StoredState::default()
            }
        };
        let now = unix_seconds()?;
        let remaining = stored.retry_until.unwrap_or(0).saturating_sub(now);
        let retry_at = if remaining == 0 {
            None
        } else {
            Instant::now().checked_add(Duration::from_secs(remaining))
        };
        if remaining > 0 && retry_at.is_none() {
            return Err(AppError::LockError);
        }
        Ok(Self {
            path,
            store,
            inner: Mutex::new(Inner {
                locked: enabled,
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
        let parent = self.path.parent().ok_or(AppError::LockError)?;
        ensure_private_dir(parent).map_err(|_| AppError::LockError)?;
        let retry_until = match inner.retry_at {
            Some(at) if at > Instant::now() => {
                let remaining = at.saturating_duration_since(Instant::now());
                let deadline = SystemTime::now()
                    .checked_add(remaining)
                    .ok_or(AppError::LockError)?
                    .duration_since(UNIX_EPOCH)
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
        };
        let bytes = serde_json::to_vec(&stored).map_err(|_| AppError::LockError)?;
        let temp = self.path.with_extension("tmp");
        use std::io::Write;
        let mut options = fs::OpenOptions::new();
        options.write(true).create(true).truncate(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options.open(&temp).map_err(|_| AppError::LockError)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            file.set_permissions(fs::Permissions::from_mode(0o600))
                .map_err(|_| AppError::LockError)?;
        }
        file.write_all(&bytes)
            .and_then(|_| file.sync_all())
            .map_err(|_| AppError::LockError)?;
        fs::rename(temp, &self.path).map_err(|_| AppError::LockError)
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
        }
    }
    /// Devuelve el estado sin exponer credenciales.
    pub fn status(&self) -> AppResult<LockStatus> {
        self.inner
            .lock()
            .map(|i| Self::status_inner(&i))
            .map_err(|_| AppError::LockError)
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
        let mut reschedule = false;
        match operation {
            Operation::Enable(pin) => {
                if inner.prefs.enabled || !valid_pin(&pin) {
                    return Err(AppError::LockError);
                }
                self.store.set(&hash_pin(&pin)?)?;
                inner.prefs.enabled = true;
                self.save(&inner)?;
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
                    inner.locked = true;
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
        if inner.locked {
            if let Some(window) = app.get_webview_window("main") {
                window.hide().map_err(|_| AppError::LockError)?;
            }
        }
        let status = Self::status_inner(&inner);
        let _ = app.emit("app-lock-changed", &status);
        if reschedule {
            Self::reschedule_timer(&mut inner, app.clone(), false);
        }
        Ok(status)
    }
    /// Impide mostrar la ventana mientras el estado esté bloqueado.
    pub fn show_if_unlocked(&self, window: &tauri::WebviewWindow) {
        if let Ok(inner) = self.inner.lock() {
            if !inner.locked {
                let _ = window.show();
                let _ = window.set_focus();
            }
        }
    }
    /// Cancela el temporizador anterior y programa uno por pérdida de foco.
    pub fn focus_changed(&self, app: AppHandle, focused: bool) {
        let Ok(mut inner) = self.inner.lock() else {
            return;
        };
        Self::reschedule_timer(&mut inner, app, focused);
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
        let start = Instant::now();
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
                && start.elapsed()
                    >= Duration::from_secs(u64::from(inner.prefs.timeout_minutes) * 60)
            {
                inner.locked = true;
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.hide();
                }
                let _ = app.emit("app-lock-changed", Self::status_inner(&inner));
            }
        }));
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
