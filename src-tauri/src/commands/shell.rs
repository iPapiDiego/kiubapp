//! Comandos del shell local; la página remota no recibe capacidades IPC.
use crate::services::shell::{self, Panel};
use crate::utils::error::{AppError, AppResult};
use serde::Deserialize;
use tauri::{AppHandle, Manager, Webview};

/// Secciones permitidas de WhatsApp Web.
#[derive(Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Section {
    Chats,
    Calls,
    Status,
    Channels,
    Communities,
    Media,
    Archived,
    Starred,
    Profile,
    WhatsappSettings,
}

/// Abre una sección mediante selectores fijos; WhatsApp puede cambiar sus atributos.
#[tauri::command]
pub async fn whatsapp_navigate(
    webview: Webview,
    app: AppHandle,
    section: Section,
) -> AppResult<()> {
    super::lock::authorize(&webview)?;
    if app
        .state::<crate::services::lock::LockService>()
        .status()?
        .locked
    {
        return Err(AppError::LockError);
    }
    let selectors = match section {
        Section::Chats => "[data-icon='chat'],[aria-label='Chats'],[title='Chats']",
        Section::Calls => "[data-icon='calls'],[data-icon='call'],[aria-label='Calls'],[title='Calls'],[aria-label='Llamadas'],[title='Llamadas']",
        Section::Status => "[data-icon='status-v3'],[aria-label='Status'],[title='Status'],[aria-label='Estados']",
        Section::Channels => "[data-icon='newsletter'],[aria-label='Channels'],[title='Channels'],[aria-label='Canales']",
        Section::Communities => "[data-icon='community'],[aria-label='Communities'],[title='Communities'],[aria-label='Comunidades']",
        Section::Media => "[data-icon='media'],[aria-label='Media'],[title='Media'],[aria-label='Multimedia'],[title='Multimedia']",
        Section::Archived => "[data-icon='archived'],[aria-label='Archived'],[title='Archived'],[aria-label='Archivados']",
        Section::Starred => "[data-icon='star'],[aria-label='Starred messages'],[title='Starred messages'],[aria-label='Mensajes destacados']",
        Section::Profile => "[data-icon='default-user'],[aria-label='Profile'],[title='Profile'],[aria-label='Perfil']",
        Section::WhatsappSettings => "[data-icon='settings'],[aria-label='Settings'],[title='Settings'],[aria-label='Configuración']",
    };
    let view = app.get_webview("whatsapp").ok_or(AppError::LockError)?;
    let script = format!("(()=>{{const e=document.querySelector({});if(e)(e.closest('button,[role=button]')||e).click()}})()", serde_json::to_string(selectors).map_err(|_| AppError::LockError)?);
    view.eval(&script).map_err(|_| AppError::LockError)
}

/// Selecciona el panel del shell.
#[tauri::command]
pub async fn show_panel(webview: Webview, app: AppHandle, panel: Panel) -> AppResult<()> {
    super::lock::authorize(&webview)?;
    shell::set_panel(&app, panel)
}

/// Ajusta la apariencia nativa de la ventana que contiene el shell local.
///
/// El frontend envía el scheme resuelto (`light` o `dark`) del tema elegido, o
/// `system` cuando la preferencia es «Sistema». En macOS se sincroniza el
/// material nativo con la apariencia; en Linux se mantiene el comportamiento
/// sólido actual sin transparencia.
#[tauri::command]
pub fn set_window_theme(webview: Webview, theme: String) -> AppResult<()> {
    super::lock::authorize(&webview)?;
    let theme = parse_window_theme(&theme)?;
    let window = webview.window();
    #[cfg(target_os = "macos")]
    let applied = crate::platform::apply_window_theme(&window, theme);
    #[cfg(not(target_os = "macos"))]
    let applied = window.set_theme(theme);
    applied.map_err(|_| AppError::Internal("No se pudo aplicar el tema".into()))
}
fn parse_window_theme(value: &str) -> AppResult<Option<tauri::Theme>> {
    match value {
        "light" => Ok(Some(tauri::Theme::Light)),
        "dark" => Ok(Some(tauri::Theme::Dark)),
        "system" => Ok(None),
        _ => Err(AppError::InvalidInput("Tema inválido".into())),
    }
}

/// Materiales nativos permitidos para la ventana local.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum WindowMaterial {
    None,
    UnderWindow,
    Sidebar,
    Hud,
    Popover,
    Menu,
    UnderPage,
    Sheet,
    Titlebar,
    WindowBackground,
    ContentBackground,
    Tooltip,
    FullScreenUi,
}

/// Cambia el material del shell local; Linux conserva su fondo sólido.
#[tauri::command]
pub fn set_window_material(
    webview: Webview,
    material: WindowMaterial,
    transparency: Option<u8>,
) -> AppResult<()> {
    super::lock::authorize(&webview)?;
    validate_transparency(transparency)?;
    #[cfg(target_os = "macos")]
    crate::platform::apply_window_material(&webview.window(), material, transparency)
        .map_err(|_| AppError::Internal("No se pudo aplicar el material".into()))?;
    #[cfg(not(target_os = "macos"))]
    let _ = (material, transparency);
    Ok(())
}

fn validate_transparency(value: Option<u8>) -> AppResult<()> {
    if value.is_some_and(|value| value > 100) {
        return Err(AppError::InvalidInput("Transparencia inválida".into()));
    }
    Ok(())
}

#[cfg(test)]
mod transparency_tests {
    use super::validate_transparency;
    #[test]
    fn validates_ipc_transparency() {
        for value in [0, 25, 100] {
            assert!(validate_transparency(Some(value)).is_ok());
        }
        assert!(validate_transparency(None).is_ok());
        assert!(validate_transparency(Some(101)).is_err());
        for value in [
            serde_json::json!(-1),
            serde_json::json!(1.2),
            serde_json::json!("50"),
            serde_json::json!(true),
            serde_json::json!(256),
        ] {
            assert!(serde_json::from_value::<u8>(value).is_err());
        }
    }
}

#[cfg(test)]
mod additional_material_tests {
    use super::WindowMaterial;

    #[test]
    fn accepts_additional_materials_and_rejects_unknown_values() {
        for name in [
            "window-background",
            "content-background",
            "tooltip",
            "full-screen-ui",
        ] {
            assert!(serde_json::from_value::<WindowMaterial>(name.into()).is_ok());
        }
        assert!(serde_json::from_value::<WindowMaterial>("invalid".into()).is_err());
    }
}
#[cfg(test)]
mod theme_tests {
    use super::*;
    #[test]
    fn accepts_only_supported_themes() {
        assert!(matches!(
            parse_window_theme("light"),
            Ok(Some(tauri::Theme::Light))
        ));
        assert!(matches!(
            parse_window_theme("dark"),
            Ok(Some(tauri::Theme::Dark))
        ));
        assert!(matches!(parse_window_theme("system"), Ok(None)));
        assert!(parse_window_theme("other").is_err());
    }
}

#[cfg(test)]
mod window_theme_dispatch_tests {
    use super::*;

    #[test]
    fn rejects_theme_ids_and_unknown_values() {
        for value in ["grafito-oscuro", "oled", "macos", "Light", ""] {
            assert!(matches!(
                parse_window_theme(value),
                Err(AppError::InvalidInput(_))
            ));
        }
    }
}

#[cfg(test)]
mod window_material_tests {
    use super::WindowMaterial;

    #[test]
    fn accepts_only_listed_materials() {
        for value in [
            "none",
            "under-window",
            "sidebar",
            "hud",
            "popover",
            "menu",
            "under-page",
            "sheet",
            "titlebar",
        ] {
            assert!(serde_json::from_value::<WindowMaterial>(value.into()).is_ok());
        }
        for value in ["", "under_window", "HUD", "blur", "liquid-glass"] {
            assert!(serde_json::from_value::<WindowMaterial>(value.into()).is_err());
        }
    }
}
