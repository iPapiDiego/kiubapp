//! Estado y peticiones de copia de chats; nunca expone rutas ni datos de cuenta.
use serde::{Deserialize, Serialize, Serializer};
use std::{
    collections::HashSet,
    ffi::CString,
    fs::{self, File, OpenOptions},
    io::{self, Read},
    os::unix::{
        fs::OpenOptionsExt,
        io::{AsRawFd, FromRawFd},
    },
    path::{Path, PathBuf},
    sync::{Mutex, OnceLock},
};

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct BackupStatus {
    pub created_at: i64,
    pub bytes: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum BackupError {
    #[error("locked")]
    Locked,
    #[error("cancelled")]
    Cancelled,
    #[error("backup_unavailable")]
    Unavailable,
    #[error("backup_action_failed")]
    Failed,
}
impl Serialize for BackupError {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(&self.to_string())
    }
}
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Prompt {
    Restore,
    Skip,
}
pub fn prompt_text(prompt: Prompt) -> &'static str {
    match prompt {
        Prompt::Restore => "Se perderán de este equipo los mensajes enviados y recibidos después de la copia y los chats vaciados o borrados volverán al estado de la copia. ¿Restaurar?",
        Prompt::Skip => "La aplicación se abrirá sin copia de seguridad previa. ¿Continuar?",
    }
}
pub trait BackupEnv: Send + Sync {
    fn data_dir(&self) -> PathBuf;
    fn locked(&self) -> bool;
    fn confirm(&self, prompt: Prompt) -> bool;
    fn storage_code(&self) -> Option<String>;
    fn restart(&self);
}

static FLIGHTS: OnceLock<Mutex<HashSet<PathBuf>>> = OnceLock::new();
struct Flight(PathBuf);
impl Flight {
    fn start(path: PathBuf) -> Result<Self, BackupError> {
        let mut active = FLIGHTS
            .get_or_init(Default::default)
            .lock()
            .map_err(|_| BackupError::Failed)?;
        if !active.insert(path.clone()) {
            return Err(BackupError::Failed);
        }
        Ok(Self(path))
    }
}
impl Drop for Flight {
    fn drop(&mut self) {
        if let Ok(mut active) = FLIGHTS.get_or_init(Default::default).lock() {
            active.remove(&self.0);
        }
    }
}
#[derive(Default)]
pub struct ChatBackup;
impl ChatBackup {
    pub fn status(&self, env: &dyn BackupEnv) -> Result<Option<BackupStatus>, BackupError> {
        if env.locked() {
            return Err(BackupError::Locked);
        }
        Ok(read_status(&env.data_dir()))
    }
    pub fn restore(&self, env: &dyn BackupEnv) -> Result<(), BackupError> {
        self.action(env, Prompt::Restore)
    }
    pub fn skip(&self, env: &dyn BackupEnv) -> Result<(), BackupError> {
        self.action(env, Prompt::Skip)
    }
    fn action(&self, env: &dyn BackupEnv, prompt: Prompt) -> Result<(), BackupError> {
        if env.locked() {
            return Err(BackupError::Locked);
        }
        let _flight = Flight::start(env.data_dir())?;
        if prompt == Prompt::Skip
            && !matches!(
                env.storage_code().as_deref(),
                Some("backup_failed" | "no_space")
            )
        {
            return Err(BackupError::Unavailable);
        }
        if !env.confirm(prompt) {
            return Err(BackupError::Cancelled);
        }
        if env.locked() {
            return Err(BackupError::Locked);
        }
        if prompt == Prompt::Skip
            && !matches!(
                env.storage_code().as_deref(),
                Some("backup_failed" | "no_space")
            )
        {
            return Err(BackupError::Unavailable);
        }
        if prompt == Prompt::Restore && read_status(&env.data_dir()).is_none() {
            return Err(BackupError::Unavailable);
        }
        marker(
            &env.data_dir(),
            if prompt == Prompt::Restore {
                "restaurar"
            } else {
                "sin-copia"
            },
        )
        .map_err(|_| BackupError::Failed)?;
        env.restart();
        Ok(())
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Info {
    created_at: i64,
    generation: u64,
    bytes: u64,
    account: String,
}
fn dir(path: &Path) -> io::Result<File> {
    OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC)
        .open(path)
}
fn open_at(parent: &File, name: &str, flags: i32, mode: libc::c_uint) -> io::Result<File> {
    let name = CString::new(name).map_err(|_| io::ErrorKind::InvalidInput)?;
    // SAFETY: name is terminated, parent owns a live descriptor, and successful fd is owned by File.
    let fd = unsafe {
        libc::openat(
            parent.as_raw_fd(),
            name.as_ptr(),
            flags | libc::O_NOFOLLOW | libc::O_CLOEXEC,
            mode,
        )
    };
    if fd < 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(unsafe { File::from_raw_fd(fd) })
}
fn read_small(parent: &File, name: &str) -> io::Result<String> {
    let file = open_at(parent, name, libc::O_RDONLY | libc::O_NONBLOCK, 0)?;
    if !file.metadata()?.is_file() {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let mut text = String::new();
    file.take(8193).read_to_string(&mut text)?;
    if text.len() > 8192 {
        return Err(io::ErrorKind::InvalidData.into());
    }
    Ok(text)
}
fn read_status(path: &Path) -> Option<BackupStatus> {
    let wa = dir(path).ok()?;
    let copy = open_at(&wa, "copia", libc::O_RDONLY | libc::O_DIRECTORY, 0).ok()?;
    let info: Info = serde_json::from_str(&read_small(&copy, "info.json").ok()?).ok()?;
    let account = read_small(&wa, "cuenta-actual").ok()?;
    let db = open_at(&copy, "chats.db", libc::O_RDONLY | libc::O_NONBLOCK, 0).ok()?;
    let meta = db.metadata().ok()?;
    if info.created_at <= 0
        || info.generation == 0
        || info.bytes == 0
        || !meta.is_file()
        || meta.len() != info.bytes
        || info.account.is_empty()
        || info.account != account
    {
        return None;
    }
    Some(BackupStatus {
        created_at: info.created_at,
        bytes: info.bytes,
    })
}
fn marker(path: &Path, name: &str) -> io::Result<bool> {
    let wa = dir(path)?;
    let copy = match open_at(&wa, "copia", libc::O_RDONLY | libc::O_DIRECTORY, 0) {
        Ok(copy) => copy,
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            let name = CString::new("copia").map_err(|_| io::ErrorKind::InvalidInput)?;
            // SAFETY: descriptor and name are valid; mkdirat never follows the final component.
            if unsafe { libc::mkdirat(wa.as_raw_fd(), name.as_ptr(), 0o700) } != 0 {
                let err = io::Error::last_os_error();
                if err.kind() != io::ErrorKind::AlreadyExists {
                    return Err(err);
                }
            } else {
                wa.sync_all()?;
            }
            open_at(&wa, "copia", libc::O_RDONLY | libc::O_DIRECTORY, 0)?
        }
        Err(error) => return Err(error),
    };
    let temp = format!(".peticion-{}", uuid::Uuid::new_v4());
    let file = open_at(
        &copy,
        &temp,
        libc::O_WRONLY | libc::O_CREAT | libc::O_EXCL,
        0o600,
    )?;
    file.set_permissions(std::os::unix::fs::PermissionsExt::from_mode(0o600))?;
    file.sync_all()?;
    let source = CString::new(temp).map_err(|_| io::ErrorKind::InvalidInput)?;
    let target = CString::new(name).map_err(|_| io::ErrorKind::InvalidInput)?;
    // SAFETY: valid names and directory descriptor; hard linking does not replace an existing entry.
    let result = unsafe {
        libc::linkat(
            copy.as_raw_fd(),
            source.as_ptr(),
            copy.as_raw_fd(),
            target.as_ptr(),
            0,
        )
    };
    let error = if result == 0 {
        None
    } else {
        Some(io::Error::last_os_error())
    };
    // SAFETY: source is our own temporary entry in the open directory.
    let removed = unsafe { libc::unlinkat(copy.as_raw_fd(), source.as_ptr(), 0) };
    if removed != 0 {
        return Err(io::Error::last_os_error());
    }
    copy.sync_all()?;
    if let Some(error) = error {
        if error.kind() != io::ErrorKind::AlreadyExists {
            return Err(error);
        }
        let existing = open_at(&copy, name, libc::O_RDONLY | libc::O_NONBLOCK, 0)?;
        let meta = existing.metadata()?;
        if !meta.is_file()
            || meta.len() != 0
            || std::os::unix::fs::PermissionsExt::mode(&meta.permissions()) & 0o777 != 0o600
        {
            return Err(io::ErrorKind::InvalidData.into());
        }
        return Ok(false);
    }
    Ok(true)
}
/// Borra copias y cuenta antes de solicitar el cierre; intenta todas las entradas.
pub fn purge_copies(path: &Path) -> Result<(), BackupError> {
    match dir(path) {
        Ok(_) => {}
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(_) => return Err(BackupError::Failed),
    }
    let entries = match fs::read_dir(path) {
        Ok(entries) => entries,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(_) => return Err(BackupError::Failed),
    };
    let mut failed = false;
    for entry in entries {
        let Ok(entry) = entry else {
            failed = true;
            continue;
        };
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if name != "copia"
            && name != "cuenta-actual"
            && !name.starts_with("antes-de-restaurar-")
            && !matches!(
                name.as_ref(),
                "chats.db.restaurando"
                    | "chats.db.restaurando-wal"
                    | "chats.db.restaurando-shm"
                    | "chats.db.restaurando-journal"
            )
        {
            continue;
        }
        let result = match fs::symlink_metadata(entry.path()) {
            Ok(meta) if meta.is_dir() => fs::remove_dir_all(entry.path()),
            Ok(_) => fs::remove_file(entry.path()),
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(e),
        };
        if result.is_err_and(|e| e.kind() != io::ErrorKind::NotFound) {
            failed = true;
        }
    }
    if failed {
        Err(BackupError::Failed)
    } else {
        Ok(())
    }
}
pub fn purge_then<T>(path: &Path, logout: impl FnOnce() -> T) -> (Result<(), BackupError>, T) {
    (purge_copies(path), logout())
}
#[cfg(test)]
#[path = "chat_backup_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "chat_backup_resume_tests.rs"]
mod resume_tests;
