//! Comandos y validaciones de seguridad para la integración con WhatsApp Web.

use crate::utils::error::{AppError, AppResult};
use serde::Serialize;

/// URL oficial de WhatsApp Web.
pub const WHATSAPP_WEB_URL: &str = "https://web.whatsapp.com";

/// Dominios permitidos para navegación interna dentro de la WebView de WhatsApp.
const ALLOWED_HOSTS: &[&str] = &["web.whatsapp.com", "www.whatsapp.com", "faq.whatsapp.com"];

/// Configuración inicial de WhatsApp Web devuelta al frontend.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WhatsAppConfig {
    /// URL base de WhatsApp Web.
    pub url: &'static str,
    /// Lista de dominios permitidos para navegación interna.
    pub allowed_hosts: &'static [&'static str],
}

/// Verifica si una URL pertenece a un dominio oficial HTTPS permitido.
pub fn validate_whatsapp_url(raw_url: &str) -> bool {
    let Some(rest) = raw_url.strip_prefix("https://") else {
        return false;
    };
    let host = rest
        .split(['/', '?', '#', ':'])
        .next()
        .unwrap_or_default()
        .to_ascii_lowercase();

    ALLOWED_HOSTS.contains(&host.as_str())
}

/// Devuelve la configuración segura para cargar WhatsApp Web.
#[tauri::command]
pub fn get_whatsapp_config() -> WhatsAppConfig {
    WhatsAppConfig {
        url: WHATSAPP_WEB_URL,
        allowed_hosts: ALLOWED_HOSTS,
    }
}

/// Valida si una URL recibida desde el frontend es segura para navegar internamente.
#[tauri::command]
pub fn is_allowed_whatsapp_url(url: String) -> AppResult<bool> {
    if url.trim().is_empty() {
        return Err(AppError::InvalidInput(
            "La URL no puede estar vacía".to_string(),
        ));
    }
    Ok(validate_whatsapp_url(url.trim()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allows_official_whatsapp_https_urls() {
        assert!(validate_whatsapp_url("https://web.whatsapp.com"));
        assert!(validate_whatsapp_url(
            "https://web.whatsapp.com/send?phone=123"
        ));
        assert!(validate_whatsapp_url("https://faq.whatsapp.com/general"));
    }

    #[test]
    fn blocks_http_and_external_urls() {
        assert!(!validate_whatsapp_url("http://web.whatsapp.com"));
        assert!(!validate_whatsapp_url("https://evil.example.com"));
        assert!(!validate_whatsapp_url("https://web.whatsapp.com.evil.com"));
        assert!(!validate_whatsapp_url("javascript:alert(1)"));
    }
}
