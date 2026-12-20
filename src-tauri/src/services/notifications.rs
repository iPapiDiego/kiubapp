//! Servicio de notificaciones nativas (placeholder listo para integrar plugin).

/// Indica si las notificaciones nativas están habilitadas en la configuración actual.
pub fn notifications_supported() -> bool {
    cfg!(target_os = "macos") || cfg!(target_os = "linux")
}
