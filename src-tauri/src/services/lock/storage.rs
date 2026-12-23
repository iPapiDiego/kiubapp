//! Persistencia no sensible de las preferencias de bloqueo y los intentos.
use crate::services::cache::ensure_private_dir;
use crate::utils::error::{AppError, AppResult};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Preferences {
    pub(super) enabled: bool,
    pub(super) timeout_minutes: u32,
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
pub(super) struct StoredState {
    pub(super) timeout_minutes: u32,
    #[serde(default)]
    pub(super) failures: u32,
    #[serde(default)]
    pub(super) retry_until: Option<u64>,
    /// Si hay PIN activado; `None` en estados anteriores a este dato.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(super) has_pin: Option<bool>,
}
impl Default for StoredState {
    fn default() -> Self {
        Self {
            timeout_minutes: 5,
            failures: 0,
            retry_until: None,
            has_pin: None,
        }
    }
}

pub(super) fn read_state(path: &Path) -> StoredState {
    match fs::read(path) {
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
    }
}

pub(super) fn write_state(path: &Path, stored: &StoredState) -> AppResult<()> {
    let parent = path.parent().ok_or(AppError::LockError)?;
    ensure_private_dir(parent).map_err(|_| AppError::LockError)?;
    let bytes = serde_json::to_vec(stored).map_err(|_| AppError::LockError)?;
    let temp = path.with_extension("tmp");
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
    fs::rename(temp, path).map_err(|_| AppError::LockError)
}

pub(super) fn retry_deadline(
    retry_until: Option<u64>,
    now: u64,
) -> AppResult<(u64, Option<std::time::Instant>)> {
    let remaining = retry_until.unwrap_or(0).saturating_sub(now);
    let retry_at = if remaining == 0 {
        None
    } else {
        std::time::Instant::now().checked_add(std::time::Duration::from_secs(remaining))
    };
    if remaining > 0 && retry_at.is_none() {
        return Err(AppError::LockError);
    }
    Ok((remaining, retry_at))
}

pub(super) fn unix_seconds() -> AppResult<u64> {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|value| value.as_secs())
        .map_err(|_| AppError::LockError)
}
