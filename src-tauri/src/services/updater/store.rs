//! Llavero y preferencias no sensibles del actualizador.
use super::{KEYRING_ACCOUNT, KEYRING_SERVICE};
use crate::utils::error::{AppError, AppResult};
use keyring::Entry;
use serde::{Deserialize, Serialize};
use std::{
    path::Path,
    sync::atomic::{AtomicBool, Ordering},
};

/// Almacén de tokens; las pruebas usan una implementación en memoria.
pub(crate) trait TokenStore: Send + Sync {
    fn get(&self) -> AppResult<String>;
    fn exists(&self) -> AppResult<bool>;
    fn set(&self, token: &str) -> AppResult<()>;
    fn delete(&self) -> AppResult<()>;
}

pub(crate) struct KeyringTokenStore {
    unavailable: AtomicBool,
}
impl KeyringTokenStore {
    pub(crate) fn new() -> Self {
        Self {
            unavailable: AtomicBool::new(false),
        }
    }
    fn entry() -> AppResult<Entry> {
        Entry::new(KEYRING_SERVICE, KEYRING_ACCOUNT).map_err(|_| AppError::UpdaterKeyring)
    }
    fn failed(&self) -> AppError {
        self.unavailable.store(true, Ordering::Release);
        AppError::UpdaterKeyring
    }
}
impl TokenStore for KeyringTokenStore {
    fn get(&self) -> AppResult<String> {
        let entry = Self::entry().map_err(|_| self.failed())?;
        match entry.get_password() {
            Ok(token) => {
                self.unavailable.store(false, Ordering::Release);
                Ok(token)
            }
            Err(keyring::Error::NoEntry) => Err(AppError::UpdaterNoToken),
            Err(_) => Err(self.failed()),
        }
    }
    fn exists(&self) -> AppResult<bool> {
        let entry = Self::entry().map_err(|_| self.failed())?;
        match entry.get_password() {
            Ok(_) => {
                self.unavailable.store(false, Ordering::Release);
                Ok(true)
            }
            Err(keyring::Error::NoEntry) => Ok(false),
            Err(_) => Err(self.failed()),
        }
    }
    fn set(&self, token: &str) -> AppResult<()> {
        let entry = Self::entry().map_err(|_| self.failed())?;
        match entry.set_password(token) {
            Ok(()) => {
                self.unavailable.store(false, Ordering::Release);
                Ok(())
            }
            Err(_) => Err(self.failed()),
        }
    }
    fn delete(&self) -> AppResult<()> {
        let entry = Self::entry().map_err(|_| self.failed())?;
        match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err(self.failed()),
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub(crate) struct Preferences {
    pub(crate) check_on_startup: bool,
    pub(crate) last_checked_at: Option<u64>,
    /// Descargar e instalar por detrás; solo actúa si la búsqueda está activada.
    pub(crate) auto_update: bool,
    /// Última versión de la que ya se avisó.
    pub(crate) notified_version: Option<String>,
}
impl Default for Preferences {
    fn default() -> Self {
        Self {
            check_on_startup: true,
            last_checked_at: None,
            auto_update: true,
            notified_version: None,
        }
    }
}
pub(crate) fn read_preferences(path: &Path) -> Preferences {
    match std::fs::read(path) {
        Ok(data) => serde_json::from_slice(&data).unwrap_or_default(),
        Err(_) => Preferences::default(),
    }
}
pub(crate) fn write_preferences(path: &Path, prefs: &Preferences) -> AppResult<()> {
    let parent = path.parent().ok_or(AppError::UpdaterKeyring)?;
    crate::services::cache::ensure_private_dir(parent).map_err(|_| AppError::UpdaterKeyring)?;
    let bytes = serde_json::to_vec(prefs).map_err(|_| AppError::UpdaterKeyring)?;
    let temp = path.with_extension("tmp");
    use std::io::Write;
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(&temp).map_err(|_| AppError::UpdaterKeyring)?;
    file.write_all(&bytes)
        .and_then(|_| file.sync_all())
        .map_err(|_| AppError::UpdaterKeyring)?;
    std::fs::rename(temp, path).map_err(|_| AppError::UpdaterKeyring)
}
