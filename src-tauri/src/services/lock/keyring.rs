//! Llavero del sistema para el hash del PIN local y detección de disponibilidad.
use crate::utils::error::{AppError, AppResult};
use std::sync::atomic::{AtomicBool, Ordering};

const SERVICE: &str = "com.whatsapp-app.desktop";
const ACCOUNT: &str = "local-pin";

/// Almacén del hash del PIN; las implementaciones de prueba usan valores por defecto.
pub(super) trait PinStore: Send + Sync {
    fn get(&self) -> AppResult<String>;
    fn exists(&self) -> AppResult<bool> {
        self.get().map(|_| true)
    }
    fn set(&self, hash: &str) -> AppResult<()>;
    fn delete(&self) -> AppResult<()>;
    fn is_unavailable(&self) -> bool {
        false
    }
}

/// Llavero nativo con marca de disponibilidad para la pantalla de aviso.
pub(super) struct KeyringStore {
    unavailable: AtomicBool,
}
impl KeyringStore {
    pub(super) fn new() -> Self {
        Self {
            unavailable: AtomicBool::new(false),
        }
    }
    pub(super) fn unavailable() -> Self {
        Self {
            unavailable: AtomicBool::new(true),
        }
    }
    fn entry() -> AppResult<keyring::Entry> {
        keyring::Entry::new(SERVICE, ACCOUNT).map_err(|_| AppError::LockError)
    }
    fn failed(&self) -> AppError {
        self.unavailable.store(true, Ordering::Release);
        AppError::LockError
    }
    fn available(&self) {
        self.unavailable.store(false, Ordering::Release);
    }
    fn read(&self, result: Result<String, keyring::Error>) -> AppResult<String> {
        match result {
            Ok(hash) => {
                self.available();
                Ok(hash)
            }
            Err(keyring::Error::NoEntry) => {
                self.available();
                Err(AppError::LockError)
            }
            Err(_) => Err(self.failed()),
        }
    }
}
impl PinStore for KeyringStore {
    fn get(&self) -> AppResult<String> {
        let entry = Self::entry().map_err(|_| self.failed())?;
        self.read(entry.get_password())
    }
    fn exists(&self) -> AppResult<bool> {
        let entry = Self::entry().map_err(|_| self.failed())?;
        match entry.get_password() {
            Ok(_) => {
                self.available();
                Ok(true)
            }
            Err(keyring::Error::NoEntry) => {
                self.available();
                Ok(false)
            }
            Err(_) => Err(self.failed()),
        }
    }
    fn set(&self, hash: &str) -> AppResult<()> {
        let entry = Self::entry().map_err(|_| self.failed())?;
        match entry.set_password(hash) {
            Ok(()) => {
                self.available();
                Ok(())
            }
            Err(_) => Err(self.failed()),
        }
    }
    fn delete(&self) -> AppResult<()> {
        let entry = Self::entry().map_err(|_| self.failed())?;
        match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => {
                self.available();
                Ok(())
            }
            Err(_) => Err(self.failed()),
        }
    }
    fn is_unavailable(&self) -> bool {
        self.unavailable.load(Ordering::Acquire)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn no_entry_does_not_mark_keyring_unavailable() {
        let store = KeyringStore::unavailable();
        assert!(matches!(
            store.read(Err(keyring::Error::NoEntry)),
            Err(AppError::LockError)
        ));
        assert!(!store.is_unavailable());
        assert_eq!(store.read(Ok("hash".into())).unwrap(), "hash");
        assert!(!store.is_unavailable());
    }
}
