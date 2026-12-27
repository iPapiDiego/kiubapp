//! Errores tipados y serializables para la frontera IPC de Tauri.

use serde::Serialize;
use thiserror::Error;

/// Error unificado de la aplicación expuesto hacia el frontend.
#[derive(Debug, Error)]
pub enum AppError {
    /// Operación que no ofrece la biblioteca subyacente.
    #[error("unsupported")]
    Unsupported,
    /// El formato real del archivo no está admitido para su tipo de adjunto.
    #[error("media_unsupported_format")]
    MediaUnsupportedFormat,
    /// El archivo supera el límite de tamaño de su tipo de adjunto.
    #[error("media_too_large")]
    MediaTooLarge,
    /// No hay conexión con WhatsApp para enviar el archivo.
    #[error("media_offline")]
    MediaOffline,
    /// El archivo ya no existe en el teléfono.
    #[error("media_gone")]
    MediaGone,
    /// El teléfono no respondió a la solicitud del archivo.
    #[error("media_phone_unreachable")]
    MediaPhoneUnreachable,
    /// Generic lock error; never reveals PIN or platform details.
    #[error("No se pudo completar la operación de bloqueo")]
    LockError,
    /// Updater: public key is not configured yet.
    #[error("updater_unconfigured")]
    UpdaterUnconfigured,
    /// Updater: no GitHub token is stored in the keyring.
    #[error("updater_no_token")]
    UpdaterNoToken,
    /// Updater: token format or length is invalid.
    #[error("updater_token_invalid")]
    UpdaterTokenInvalid,
    /// La aplicación oficial de WhatsApp no está instalada en este equipo.
    #[error("official_app_missing")]
    OfficialAppMissing,
    /// Updater: GitHub rejected the token (401 or private repo hidden as 404).
    #[error("updater_unauthorized")]
    UpdaterUnauthorized,
    /// Updater: token lacks permission for the repository (403/429).
    #[error("updater_forbidden")]
    UpdaterForbidden,
    /// Updater: GitHub rate limit; carries the seconds to wait.
    #[error("updater_rate_limited")]
    UpdaterRateLimited(u64),
    #[error("El nombre debe tener entre 1 y 30 caracteres visibles.")]
    IdentityName,
    #[error("Elige una imagen PNG de entre 16 y 1024 píxeles y menos de 1 MB.")]
    IdentityIcon,
    #[error("No se pudo guardar el nombre o el icono.")]
    IdentityStorage,
    /// Updater: release or asset not found.
    #[error("updater_not_found")]
    UpdaterNotFound,
    /// Updater: network or timeout failure.
    #[error("updater_offline")]
    UpdaterOffline,
    /// Updater: package signature is missing or invalid.
    #[error("updater_invalid_signature")]
    UpdaterInvalidSignature,
    /// Updater: not enough disk space to install the update.
    #[error("updater_no_space")]
    UpdaterNoSpace,
    /// Updater: installation is disabled in development builds.
    #[error("updater_development")]
    UpdaterDevelopment,
    /// Updater: available version is not newer than the current version.
    #[error("updater_not_newer")]
    UpdaterNotNewer,
    /// Updater: system package installs (.deb, .rpm, Arch) are updated manually.
    #[error("updater_deb_manual")]
    UpdaterDebManual,
    /// Updater: the app is locked.
    #[error("updater_locked")]
    UpdaterLocked,
    /// Updater: OS keyring unavailable.
    #[error("updater_keyring")]
    UpdaterKeyring,
    /// Updater: malformed manifest or GitHub response.
    #[error("updater_invalid_data")]
    UpdaterInvalidData,
    /// Updater: installation failed.
    #[error("updater_install_failed")]
    UpdaterInstallFailed,
    /// El usuario canceló la autorización de polkit.
    #[error("updater_auth_dismissed")]
    UpdaterAuthDismissed,
    /// No hay agente de autorización disponible.
    #[error("updater_auth_unavailable")]
    UpdaterAuthUnavailable,
    /// El gestor de paquetes ya está ocupado.
    #[error("updater_package_busy")]
    UpdaterPackageBusy,
    /// Faltan dependencias para instalar el paquete.
    #[error("updater_dependency_missing")]
    UpdaterDependencyMissing,
    /// El paquete no coincide con la aplicación o arquitectura.
    #[error("updater_package_mismatch")]
    UpdaterPackageMismatch,
    /// Updater: no verified update is ready.
    #[error("updater_not_ready")]
    UpdaterNotReady,
    /// Updater: another operation or sidecar work is in progress.
    #[error("updater_busy")]
    UpdaterBusy,
    /// Cierre de sesión: no se pudo borrar lo guardado en el equipo.
    #[error(
        "No se pudieron borrar los datos de este equipo. Reinicia la app e inténtalo de nuevo."
    )]
    LogoutLocalDelete,
    /// Cierre de sesión: el motor de WhatsApp no está en marcha.
    #[error("El motor de WhatsApp no está disponible. Reinicia la app e inténtalo de nuevo.")]
    LogoutUnavailable,
    /// Cierre de sesión: no llegó confirmación.
    #[error("No se pudo confirmar el cierre de sesión. Inténtalo de nuevo.")]
    LogoutUnconfirmed,
    /// El usuario canceló el diálogo nativo de confirmación.
    #[error("cancelled")]
    Cancelled,
    /// No se pudieron apartar las bases locales o preparar una clave nueva.
    #[error("storage_start_over_failed")]
    StorageStartOver,
    /// El proceso de vinculación no está disponible o dejó de responder.
    #[error("sidecar_unavailable")]
    SidecarUnavailable,
    /// Error de entrada/salida al gestionar caché o directorios locales.
    #[error("Error de almacenamiento local: {0}")]
    Io(#[from] std::io::Error),

    /// Error de validación en parámetros recibidos desde el frontend.
    #[error("Entrada inválida: {0}")]
    InvalidInput(String),

    /// Error interno al interactuar con rutas o APIs de Tauri.
    #[error("Error interno de la aplicación: {0}")]
    Internal(String),
}

impl Serialize for AppError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        serializer.serialize_str(&self.to_string())
    }
}

/// Alias conveniente para resultados que cruzan la frontera IPC.
pub type AppResult<T> = Result<T, AppError>;
