//! Master key management and one-child key delivery.
use argon2::password_hash::rand_core::{OsRng, RngCore};
use base64::{engine::general_purpose::STANDARD, Engine};
use std::{
    fs::File,
    io::{self, Read, Write},
    os::{fd::AsRawFd, unix::process::CommandExt},
    path::Path,
    process::{Child, Command},
};
use zeroize::{Zeroize, Zeroizing};

#[derive(Debug)]
pub struct KeyStoreError;
pub trait KeyStore: Send + Sync {
    fn read(&self) -> Result<Option<String>, KeyStoreError>;
    fn write(&self, value: &str) -> Result<(), KeyStoreError>;
}
pub struct SystemKeyStore;
impl KeyStore for SystemKeyStore {
    fn read(&self) -> Result<Option<String>, KeyStoreError> {
        let entry = keyring::Entry::new("com.whatsapp-app.desktop", "data-key")
            .map_err(|_| KeyStoreError)?;
        match entry.get_password() {
            Ok(value) => Ok(Some(value)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(_) => Err(KeyStoreError),
        }
    }
    fn write(&self, value: &str) -> Result<(), KeyStoreError> {
        keyring::Entry::new("com.whatsapp-app.desktop", "data-key")
            .map_err(|_| KeyStoreError)?
            .set_password(value)
            .map_err(|_| KeyStoreError)
    }
}
#[derive(Clone, Copy)]
pub enum DataKeyError {
    KeyMissing,
    KeyringUnavailable,
    KeyInvalid,
    Other,
}
impl DataKeyError {
    pub fn code(&self) -> &str {
        match self {
            Self::KeyMissing => "key_missing",
            Self::KeyringUnavailable => "keyring_unavailable",
            Self::KeyInvalid => "key_invalid",
            Self::Other => "other",
        }
    }
}
pub struct DataKey([u8; 32]);
impl Drop for DataKey {
    fn drop(&mut self) {
        self.0.zeroize();
    }
}
impl DataKey {
    pub fn as_bytes(&self) -> &[u8; 32] {
        &self.0
    }
    /// Lee y valida la clave guardada sin escribir ni crear nada.
    pub(crate) fn stored(store: &dyn KeyStore) -> Result<Option<Self>, DataKeyError> {
        let Some(value) = store.read().map_err(|_| DataKeyError::KeyringUnavailable)? else {
            return Ok(None);
        };
        let value = Zeroizing::new(value);
        let mut bytes = Zeroizing::new([0u8; 32]);
        let len = STANDARD
            .decode_slice(value.as_bytes(), &mut bytes[..])
            .map_err(|_| DataKeyError::KeyInvalid)?;
        if len != bytes.len() || bytes.iter().all(|&byte| byte == 0) {
            return Err(DataKeyError::KeyInvalid);
        }
        Ok(Some(Self(*bytes)))
    }
    pub fn load(store: &dyn KeyStore, data_dir: &Path) -> Result<Self, DataKeyError> {
        if let Some(key) = Self::stored(store)? {
            return Ok(key);
        }
        for name in ["session.db", "chats.db"] {
            match File::open(data_dir.join(name)) {
                Ok(mut file) => {
                    let mut header = [0; 16];
                    let mut n = 0;
                    while n < header.len() {
                        match file.read(&mut header[n..]) {
                            Ok(0) => break,
                            Ok(count) => n += count,
                            Err(_) => return Err(DataKeyError::Other),
                        }
                    }
                    if n > 0 && (n != 16 || &header != b"SQLite format 3\0") {
                        return Err(DataKeyError::KeyMissing);
                    }
                }
                Err(e) if e.kind() == io::ErrorKind::NotFound => {}
                Err(_) => return Err(DataKeyError::Other),
            }
        }
        Self::create(store)
    }
    fn create(store: &dyn KeyStore) -> Result<Self, DataKeyError> {
        let mut key = Self([0; 32]);
        OsRng
            .try_fill_bytes(&mut key.0)
            .map_err(|_| DataKeyError::KeyringUnavailable)?;
        let encoded = Zeroizing::new(STANDARD.encode(key.as_bytes()));
        store
            .write(&encoded)
            .map_err(|_| DataKeyError::KeyringUnavailable)?;
        let reread = Zeroizing::new(
            store
                .read()
                .map_err(|_| DataKeyError::KeyringUnavailable)?
                .ok_or(DataKeyError::KeyringUnavailable)?,
        );
        if *reread != *encoded {
            return Err(DataKeyError::KeyringUnavailable);
        }
        Ok(key)
    }
}

/// Sobrescribe la clave guardada con una nueva aleatoria y comprueba la relectura.
pub fn replace_key(store: &dyn KeyStore) -> Result<(), DataKeyError> {
    DataKey::create(store).map(|_| ())
}
#[cfg(test)]
fn load(store: &dyn KeyStore, dir: &Path) -> Result<DataKey, DataKeyError> {
    DataKey::load(store, dir)
}

/// Send the key over a close-on-exec pipe inherited by only the intended child.
pub fn spawn_with_key(command: &mut Command, key: &DataKey) -> io::Result<Child> {
    let (reader, mut writer) = io::pipe()?;
    let fd = reader.as_raw_fd();
    command.arg("--key-fd").arg(fd.to_string());
    // SAFETY: fcntl is async-signal-safe and only adjusts the child's descriptor.
    unsafe {
        command.pre_exec(move || {
            let flags = libc::fcntl(fd, libc::F_GETFD);
            if flags < 0 || libc::fcntl(fd, libc::F_SETFD, flags & !libc::FD_CLOEXEC) < 0 {
                return Err(io::Error::last_os_error());
            }
            Ok(())
        });
    }
    let mut child = command.spawn()?;
    drop(reader);
    if let Err(err) = writer.write_all(key.as_bytes()) {
        drop(writer);
        let _ = child.kill();
        let _ = child.wait();
        return Err(err);
    }
    drop(writer);
    Ok(child)
}
pub fn retries_automatically(code: &str) -> bool {
    matches!(code, "busy" | "other")
}
#[cfg(test)]
#[path = "data_key_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "data_key_recovery_tests.rs"]
mod recovery_tests;

#[cfg(test)]
#[allow(clippy::non_octal_unix_permissions)]
#[path = "data_key_contract_tests.rs"]
mod contract_tests;
