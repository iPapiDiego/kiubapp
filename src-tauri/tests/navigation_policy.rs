//! Pruebas de integración de la política de navegación (criterios C1–C5).

use tauri::Url;
use whatsapp_app_lib::services::navigation::{
    navigation_action, new_window_action, webview_user_agent, LinkAction,
};

fn parse(raw: &str) -> Url {
    Url::parse(raw).expect("URL de prueba inválida")
}

#[test]
fn c1_navigation_allows_whatsapp_web_and_blank() {
    for raw in [
        "https://web.whatsapp.com",
        "https://web.whatsapp.com/",
        "https://web.whatsapp.com/send?phone=123456&text=hola",
        "https://web.whatsapp.com/settings/profile#section",
        "about:blank",
    ] {
        assert_eq!(
            navigation_action(&parse(raw)),
            LinkAction::Allow,
            "debe permitir {raw}"
        );
    }

    for raw in [
        "https://faq.whatsapp.com/general",
        "http://web.whatsapp.com",
        "https://example.com",
    ] {
        assert_ne!(
            navigation_action(&parse(raw)),
            LinkAction::Allow,
            "no debe permitir internamente {raw}"
        );
    }
}

#[test]
fn c2_navigation_opens_external_http_and_mailto() {
    for raw in [
        "https://faq.whatsapp.com/general",
        "https://www.whatsapp.com/",
        "http://web.whatsapp.com",
        "https://example.com/path?query=1",
        "http://example.com",
        "mailto:soporte@example.com",
    ] {
        assert_eq!(
            navigation_action(&parse(raw)),
            LinkAction::OpenExternal,
            "debe abrir fuera {raw}"
        );
    }

    for raw in [
        "https://web.whatsapp.com",
        "about:blank",
        "javascript:alert(1)",
        "file:///etc/passwd",
    ] {
        assert_ne!(
            navigation_action(&parse(raw)),
            LinkAction::OpenExternal,
            "no debe abrir fuera {raw}"
        );
    }
}

#[test]
fn c3_navigation_blocks_dangerous_schemes_and_lookalike_hosts() {
    for raw in [
        "javascript:alert(1)",
        "file:///etc/passwd",
        "data:text/html,hola",
        "ftp://example.com/archivo",
        "custom-scheme://abrir",
        "https://web.whatsapp.com.evil.com",
        "https://evilweb.whatsapp.com",
    ] {
        assert_eq!(
            navigation_action(&parse(raw)),
            LinkAction::Block,
            "debe bloquear {raw}"
        );
    }

    for raw in [
        "https://web.whatsapp.com",
        "about:blank",
        "https://example.com",
        "mailto:soporte@example.com",
    ] {
        assert_ne!(
            navigation_action(&parse(raw)),
            LinkAction::Block,
            "no debe bloquear {raw}"
        );
    }
}

#[test]
fn c4_new_window_external_allowed_and_whatsapp_blocked() {
    for raw in [
        "https://example.com",
        "http://example.com/foo",
        "https://faq.whatsapp.com/general",
        "mailto:alguien@example.com",
    ] {
        assert_eq!(
            new_window_action(&parse(raw)),
            LinkAction::OpenExternal,
            "debe abrir fuera {raw}"
        );
    }

    for raw in [
        "https://web.whatsapp.com",
        "https://web.whatsapp.com/send?phone=1",
        "javascript:alert(1)",
        "file:///etc/passwd",
        "data:text/plain,hola",
        "blob:https://web.whatsapp.com/123",
    ] {
        assert_eq!(
            new_window_action(&parse(raw)),
            LinkAction::Block,
            "debe bloquear {raw}"
        );
    }

    for raw in ["https://example.com", "https://web.whatsapp.com"] {
        assert_ne!(
            new_window_action(&parse(raw)),
            LinkAction::Block,
            "no debe bloquear {raw}"
        );
    }

    for raw in [
        "https://web.whatsapp.com",
        "javascript:alert(1)",
        "file:///etc/passwd",
        "data:text/plain,hola",
        "blob:https://web.whatsapp.com/123",
    ] {
        assert_ne!(
            new_window_action(&parse(raw)),
            LinkAction::OpenExternal,
            "no debe abrir fuera {raw}"
        );
    }
}

#[test]
fn c5_user_agent_is_non_empty_and_brand_free() {
    let ua = webview_user_agent();
    assert!(!ua.trim().is_empty(), "el UA no puede estar vacío");
    let lower = ua.to_ascii_lowercase();
    assert!(!lower.contains("tauri"), "el UA no debe contener Tauri: {ua}");
    assert!(!lower.contains("wry"), "el UA no debe contener wry: {ua}");
}

#[cfg(target_os = "macos")]
#[test]
fn c5_user_agent_macos_includes_safari() {
    let ua = webview_user_agent();
    assert!(
        ua.contains("Safari"),
        "el UA en macOS debe contener Safari: {ua}"
    );
}

#[cfg(target_os = "linux")]
#[test]
fn c5_user_agent_linux_includes_chrome() {
    let ua = webview_user_agent();
    assert!(
        ua.contains("Chrome"),
        "el UA en Linux debe contener Chrome: {ua}"
    );
}
