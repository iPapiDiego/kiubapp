//! Clasificación de errores del plugin y utilidades de bloqueo/ocupación.
use super::{SecretToken, UpdaterService};
use crate::utils::error::AppError;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Manager, Runtime};

pub(super) struct BusyGuard<'a>(pub(super) &'a AtomicBool);
impl Drop for BusyGuard<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

pub(super) fn app_is_locked<R: Runtime>(app: &AppHandle<R>) -> bool {
    #[cfg(test)]
    if let Some(lock) = app.try_state::<super::TestLock>() {
        return lock.0.load(Ordering::Acquire);
    }
    app.try_state::<crate::services::lock::LockService>()
        .and_then(|lock| lock.status().ok())
        .map(|status| status.locked)
        .unwrap_or(true)
}

pub(super) fn is_no_space(error: &std::io::Error) -> bool {
    error.raw_os_error() == Some(28) || error.raw_os_error() == Some(112) || {
        let message = error.to_string().to_lowercase();
        message.contains("no space left") || message.contains("not enough space")
    }
}
/// GitHub cuenta el límite de peticiones por hora.
const DOWNLOAD_LIMIT_WAIT: u64 = 60 * 60;

/// Como `map_plugin_error`, distinguiendo el límite de peticiones al descargar.
pub(super) fn download_error(error: tauri_plugin_updater::Error, authorized: bool) -> AppError {
    let limited = matches!(&error, tauri_plugin_updater::Error::Network(message)
        if message.contains("status: 429") || (!authorized && message.contains("status: 403")));
    if limited {
        AppError::UpdaterRateLimited(DOWNLOAD_LIMIT_WAIT)
    } else {
        map_plugin_error(error)
    }
}

impl UpdaterService {
    /// El plugin no dice el estado HTTP de su lectura del manifiesto: si no
    /// encuentra nada, se repite la petición solo para explicar el motivo.
    pub(super) async fn manifest_error(
        &self,
        error: tauri_plugin_updater::Error,
        url: &str,
        token: Option<&SecretToken>,
    ) -> AppError {
        if matches!(error, tauri_plugin_updater::Error::ReleaseNotFound) {
            if let Err(cause) =
                super::network::github_get(url, token, "application/octet-stream", &self.net).await
            {
                return cause;
            }
        }
        map_plugin_error(error)
    }
}

pub(super) fn map_plugin_error(error: tauri_plugin_updater::Error) -> AppError {
    use tauri_plugin_updater::Error as PluginError;
    match error {
        PluginError::Minisign(_)
        | PluginError::Base64(_)
        | PluginError::SignatureUtf8(_)
        | PluginError::SignedVersionMismatch { .. }
        | PluginError::MissingSignedVersion => AppError::UpdaterInvalidSignature,
        PluginError::Io(io) => {
            if is_no_space(&io) {
                AppError::UpdaterNoSpace
            } else {
                AppError::UpdaterInstallFailed
            }
        }
        PluginError::Network(message) => {
            let lower = message.to_lowercase();
            if lower.contains("status: 401") {
                AppError::UpdaterUnauthorized
            } else if lower.contains("status: 403") {
                AppError::UpdaterForbidden
            } else if lower.contains("status: 404") {
                AppError::UpdaterNotFound
            } else {
                AppError::UpdaterOffline
            }
        }
        PluginError::Reqwest(error) => {
            if error.is_timeout() || error.is_connect() {
                AppError::UpdaterOffline
            } else {
                AppError::UpdaterInstallFailed
            }
        }
        _ => AppError::UpdaterInstallFailed,
    }
}
