//! Política de navegación de la WebView de WhatsApp.

use tauri::Url;

/// Acción aplicable a una URL solicitada por la WebView.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LinkAction {
    /// Continuar en la WebView actual.
    Allow,
    /// Abrir con el navegador o gestor predeterminado del sistema.
    OpenExternal,
    /// Rechazar la solicitud.
    Block,
}

/// Decide la navegación principal sin confiar en hosts que imitan al oficial.
pub fn navigation_action(url: &Url) -> LinkAction {
    let host = url.host_str().unwrap_or_default();
    if host != "web.whatsapp.com" && host.contains("web.whatsapp.com") {
        return LinkAction::Block;
    }
    match url.scheme() {
        "https" if host == "web.whatsapp.com" => LinkAction::Allow,
        "about" if url.as_str() == "about:blank" => LinkAction::Allow,
        "http" | "https" | "mailto" => LinkAction::OpenExternal,
        _ => LinkAction::Block,
    }
}

/// Impide ventanas nuevas y permite abrir destinos externos seguros fuera de la app.
pub fn new_window_action(url: &Url) -> LinkAction {
    match navigation_action(url) {
        LinkAction::OpenExternal => LinkAction::OpenExternal,
        LinkAction::Allow | LinkAction::Block => LinkAction::Block,
    }
}

/// Identificador de navegador compatible con WhatsApp Web para el sistema actual.
#[cfg(target_os = "macos")]
pub fn webview_user_agent() -> &'static str {
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15"
}

/// Identificador de navegador compatible con WhatsApp Web para el sistema actual.
#[cfg(target_os = "linux")]
pub fn webview_user_agent() -> &'static str {
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
}

/// Identificador genérico para plataformas fuera del alcance principal.
#[cfg(not(any(target_os = "macos", target_os = "linux")))]
pub fn webview_user_agent() -> &'static str {
    "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
}
