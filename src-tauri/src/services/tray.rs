//! Menú e icono de bandeja de la aplicación.

use crate::services::window::{show_main_window, APP_TITLE};
use tauri::image::Image;
use tauri::menu::{MenuBuilder, MenuItemBuilder};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::App;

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
/// Linux pinta el PNG tal cual: disco verde y glifo blanco, visible en paneles claros y oscuros.
#[cfg(target_os = "linux")]
const ICON: &[u8] = include_bytes!("../../icons/tray/tray-linux.png");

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
        .tooltip(APP_TITLE)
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
