//! Private, short-lived upload files; paths never cross into the frontend.
use crate::utils::error::{AppError, AppResult};
use std::{
    fs::{self, OpenOptions},
    io::Write,
    path::{Path, PathBuf},
};

pub struct TemporaryVoice(PathBuf);
impl TemporaryVoice {
    pub fn create(base: &Path, bytes: &[u8]) -> AppResult<Self> {
        let dir = directory(base)?;
        let path = dir.join(format!("{}.ogg", uuid::Uuid::new_v4()));
        let mut options = OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let file = options.open(&path).map_err(|_| storage_error())?;
        let item = Self(path);
        let mut file = file;
        file.write_all(bytes).map_err(|_| storage_error())?;
        Ok(item)
    }
    pub fn path(&self) -> &Path {
        &self.0
    }
}
impl Drop for TemporaryVoice {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}
fn storage_error() -> AppError {
    AppError::Internal("No se pudo preparar el audio temporal".into())
}
fn directory(base: &Path) -> AppResult<PathBuf> {
    let dir = base.join("voice-tmp");
    if let Ok(metadata) = fs::symlink_metadata(&dir) {
        if !metadata.file_type().is_dir() || metadata.file_type().is_symlink() {
            return Err(storage_error());
        }
    }
    crate::services::cache::ensure_private_dir(&dir).map_err(|_| storage_error())?;
    Ok(dir)
}
/// Remove only files created by this recorder after an unclean shutdown.
pub fn cleanup(base: &Path) -> AppResult<()> {
    let dir = directory(base)?;
    for entry in fs::read_dir(dir).map_err(|_| storage_error())? {
        let entry = entry.map_err(|_| storage_error())?;
        let name = entry.file_name();
        let Some(name) = name.to_str() else { continue };
        let Some(id) = name.strip_suffix(".ogg") else {
            continue;
        };
        if uuid::Uuid::parse_str(id).is_ok_and(|u| u.to_string() == id) {
            fs::remove_file(entry.path()).map_err(|_| storage_error())?;
        }
    }
    Ok(())
}
