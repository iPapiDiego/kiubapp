//! Errores tipados y serializables para la frontera IPC de Tauri.

use serde::Serialize;
use thiserror::Error;

/// Error unificado de la aplicación expuesto hacia el frontend.
#[derive(Debug, Error)]
pub enum AppError {
    /// Operación que no ofrece la biblioteca subyacente.
    #[error("unsupported")]
    Unsupported,
    /// Generic lock error; never reveals PIN or platform details.
    #[error("No se pudo completar la operación de bloqueo")]
    LockError,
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
