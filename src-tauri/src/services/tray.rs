//! Menú e icono de bandeja de la aplicación.

use crate::services::identity::app_name;
use crate::services::window::show_main_window;
use std::path::Path;
use tauri::image::Image;
use tauri::menu::{MenuBuilder, MenuItemBuilder};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{App, AppHandle};

/// Identificador de la bandeja del sistema.
pub const TRAY_ID: &str = "main-tray";
pub(super) const MENU_ID_SHOW: &str = "tray-show";
pub(super) const MENU_ID_RELOAD: &str = "webview-reload";
pub(super) const MENU_ID_QUIT: &str = "app-quit";
pub(super) const MENU_ID_CLEAR_CACHE: &str = "clear-cache";
pub(super) const MENU_ID_LOGOUT: &str = "logout-clear-data";

/// En macOS es una plantilla que el sistema tiñe.
#[cfg(not(target_os = "linux"))]
const ICON: &[u8] = include_bytes!("../../icons/tray/tray@2x.png");
/// Linux pinta el PNG tal cual: disco de color y glifo blanco, visible en paneles claros y oscuros.
#[cfg(target_os = "linux")]
const ICON: &[u8] = include_bytes!("../../icons/tray/tray-linux.png");

/// Pone el nombre en la bandeja y el icono propio; sin él, vuelve el de la app.
pub(super) fn refresh(app: &AppHandle, custom: Option<&Path>) -> tauri::Result<()> {
    let Some(tray) = app.tray_by_id(TRAY_ID) else {
        return Ok(());
    };
    tray.set_tooltip(Some(app_name()))?;
    match custom {
        Some(path) => tray.set_icon(Some(Image::from_path(path)?)),
        None => tray.set_icon_templated(Some(Image::from_bytes(ICON)?)),
    }
}

/// Crea la bandeja y sus acciones de navegación y datos locales.
pub fn create_tray(app: &App) -> tauri::Result<()> {
    let show = MenuItemBuilder::with_id(MENU_ID_SHOW, "Mostrar").build(app)?;
    let reload = MenuItemBuilder::with_id(MENU_ID_RELOAD, "Recargar").build(app)?;
    let cache = MenuItemBuilder::with_id(MENU_ID_CLEAR_CACHE, "Limpiar caché").build(app)?;
    let logout =
        MenuItemBuilder::with_id(MENU_ID_LOGOUT, "Cerrar sesión y borrar datos…").build(app)?;
    let quit = MenuItemBuilder::with_id(MENU_ID_QUIT, "Salir").build(app)?;
    let menu = MenuBuilder::new(app)
        .items(&[&show, &reload, &cache, &logout, &quit])
        .build()?;
    let icon = Image::from_bytes(ICON)?;
    TrayIconBuilder::with_id(TRAY_ID)
        .icon_templated(icon)
        .tooltip(app_name())
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}
