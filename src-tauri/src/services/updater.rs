//! Actualizador firmado para macOS (.app) y Linux (AppImage).
//!
//! El token de GitHub solo vive en el llavero del sistema y nunca se expone a
//! la interfaz, a errores, a preferencias ni a logs. La descarga y la
//! instalación las hace `tauri-plugin-updater` en Rust; las URLs que acepta
//! este módulo son HTTPS de la API de GitHub o redirecciones de sus CDN.

use crate::utils::error::{AppError, AppResult};
use serde::Serialize;
use std::{
    fmt,
    sync::Arc,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Manager};

mod account;
mod network;
mod plugin;
mod restart;
mod service;
mod store;
pub use network::version_is_newer;
pub use service::UpdaterService;

/// Comando exacto para actualizar la instalación .deb (se muestra y copia en Ajustes).
pub const MANUAL_UPDATE_COMMAND: &str = "gh release download -R iPapiDiego/whatsapp-app -p whatsapp.sh --clobber && less whatsapp.sh && bash whatsapp.sh update";
const REPO: &str = "iPapiDiego/whatsapp-app";
const API_BASE: &str = "https://api.github.com";
const KEYRING_SERVICE: &str = "com.whatsapp-app.desktop";
const KEYRING_ACCOUNT: &str = "github-updater-token";
const MAX_DOCUMENT_BYTES: usize = 512 * 1024;
const MAX_NOTES_CHARS: usize = 4000;
const ALLOWED_HOSTS: &[&str] = &[
    "api.github.com",
    "github.com",
    "release-assets.githubusercontent.com",
    "objects.githubusercontent.com",
];
const CHECK_INTERVAL_MS: u64 = 24 * 60 * 60 * 1000;
const SIDECAR_DRAIN: Duration = Duration::from_secs(30);

/// Tipo de instalación detectado de forma fiable.
#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum InstallKind {
    MacosApp,
    LinuxAppImage,
    LinuxDeb,
    Development,
    Unsupported,
}

/// Fase visible del actualizador.
#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum UpdaterPhase {
    Idle,
    Unconfigured,
    Checking,
    UpToDate,
    Available,
    Downloading,
    Verifying,
    Installing,
    Ready,
    Error,
    Restarting,
}

/// Error no sensible listo para la interfaz.
#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UpdaterErrorInfo {
    pub code: String,
    pub message: String,
}

/// Versión disponible con notas en texto plano.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub version: String,
    pub notes: String,
    pub published_at: Option<String>,
}

/// Progreso de descarga e instalación.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgress {
    pub downloaded: u64,
    pub total: Option<u64>,
    pub percent: Option<u8>,
}

/// Estado completo no sensible expuesto a la interfaz.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdaterStatus {
    pub current_version: String,
    pub has_token: bool,
    pub configured: bool,
    pub install_kind: InstallKind,
    pub can_install: bool,
    pub manual_command: Option<String>,
    pub check_on_startup: bool,
    pub last_checked_at: Option<u64>,
    pub phase: UpdaterPhase,
    pub update: Option<UpdateInfo>,
    pub progress: Option<UpdateProgress>,
    pub error: Option<UpdaterErrorInfo>,
}

/// Token en memoria que no se imprime ni se serializa.
pub(crate) struct SecretToken(String);
impl SecretToken {
    pub(crate) fn parse(raw: &str) -> AppResult<Self> {
        let token = raw.trim();
        if !valid_token(token) {
            return Err(AppError::UpdaterTokenInvalid);
        }
        Ok(Self(token.to_string()))
    }
    fn expose(&self) -> &str {
        &self.0
    }
}
impl fmt::Debug for SecretToken {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("SecretToken(<oculto>)")
    }
}
impl Drop for SecretToken {
    fn drop(&mut self) {
        self.0.clear();
    }
}

/// Valida prefijo, longitud y caracteres del token antes de guardarlo o usarlo.
pub fn valid_token(token: &str) -> bool {
    if !(20..=255).contains(&token.len()) {
        return false;
    }
    if token
        .bytes()
        .any(|byte| !(byte.is_ascii_alphanumeric() || byte == b'_'))
    {
        return false;
    }
    const PREFIXES: [&str; 6] = ["github_pat_", "ghp_", "gho_", "ghu_", "ghs_", "ghr_"];
    PREFIXES.iter().any(|prefix| token.starts_with(prefix))
}

fn error_info(error: &AppError) -> UpdaterErrorInfo {
    let message = match error {
        AppError::UpdaterUnconfigured => {
            "Aún no configurada: falta la clave pública de actualizaciones."
        }
        AppError::UpdaterNoToken => "Añade un permiso de GitHub para buscar actualizaciones.",
        AppError::UpdaterTokenInvalid => "El formato del permiso de GitHub no es válido.",
        AppError::UpdaterUnauthorized => "El permiso de GitHub ha caducado o no es válido.",
        AppError::UpdaterForbidden => {
            "El permiso de GitHub no tiene acceso a este repositorio (necesita Contents: read)."
        }
        AppError::UpdaterNotFound => "No se encontró ninguna versión publicada.",
        AppError::UpdaterOffline => {
            "Sin conexión. Comprueba tu conexión a Internet e inténtalo de nuevo."
        }
        AppError::UpdaterInvalidSignature => {
            "La firma de la actualización no es válida; no se instalará."
        }
        AppError::UpdaterNoSpace => {
            "No hay espacio suficiente para descargar e instalar la actualización."
        }
        AppError::UpdaterDevelopment => "No se puede instalar desde el modo de desarrollo.",
        AppError::UpdaterNotNewer => "Ya tienes la última versión disponible.",
        AppError::UpdaterDebManual => "La versión .deb se actualiza con el comando manual.",
        AppError::UpdaterLocked => "La aplicación está bloqueada.",
        AppError::UpdaterKeyring => "No se pudo acceder al llavero del sistema.",
        AppError::UpdaterBusy => "Hay una operación en curso. Inténtalo cuando termine.",
        AppError::UpdaterNotReady => "No hay ninguna actualización instalada lista para reiniciar.",
        _ => "No se pudo completar la actualización.",
    };
    UpdaterErrorInfo {
        code: error.to_string(),
        message: message.to_string(),
    }
}

fn detect_install_kind() -> InstallKind {
    if cfg!(debug_assertions) {
        return InstallKind::Development;
    }
    #[cfg(target_os = "macos")]
    {
        InstallKind::MacosApp
    }
    #[cfg(target_os = "linux")]
    {
        let appimage = std::env::var_os("APPIMAGE").is_some_and(|path| !path.is_empty());
        if appimage {
            InstallKind::LinuxAppImage
        } else {
            InstallKind::LinuxDeb
        }
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        InstallKind::Unsupported
    }
}

/// Clave pública configurada en `plugins.updater.pubkey`.
pub fn configured_pubkey(app: &AppHandle) -> String {
    app.config()
        .plugins
        .0
        .get("updater")
        .and_then(|value| value.get("pubkey"))
        .and_then(|value| value.as_str())
        .unwrap_or("")
        .trim()
        .to_string()
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}
pub(crate) fn due_for_startup_check(
    enabled: bool,
    last_checked_at: Option<u64>,
    now_ms: u64,
) -> bool {
    enabled && last_checked_at.is_none_or(|last| now_ms.saturating_sub(last) >= CHECK_INTERVAL_MS)
}

/// Espera a que terminen las peticiones del sidecar y lo cierra de forma ordenada.
pub fn shutdown_for_restart(app: &AppHandle) -> AppResult<()> {
    let Some(bridge) = app.try_state::<Arc<crate::services::wa_bridge::WaBridge>>() else {
        return Ok(());
    };
    let bridge = bridge.inner().clone();
    let deadline = Instant::now() + SIDECAR_DRAIN;
    while bridge.pending_requests() > 0 {
        if Instant::now() >= deadline {
            return Err(AppError::UpdaterBusy);
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    if let Some(voice) = app.try_state::<crate::services::voice::VoiceService>() {
        voice.cancel();
    }
    bridge.shutdown();
    Ok(())
}

#[cfg(test)]
#[path = "updater_plugin_tests.rs"]
mod plugin_tests;
#[cfg(test)]
#[path = "updater_state_tests.rs"]
mod state_tests;
#[cfg(test)]
#[path = "updater_test_server.rs"]
mod test_server;
#[cfg(test)]
#[path = "updater_tests.rs"]
mod tests;
