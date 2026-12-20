//! Ciclo de vida de la ventana principal, bandeja del sistema y menú de aplicación.

#[cfg(target_os = "linux")]
use crate::services::cache;
use crate::services::navigation::{
    navigation_action, new_window_action, webview_user_agent, LinkAction,
};
use crate::services::unread::{notification_body, should_notify, unread_from_title};
use crate::utils::error::AppError;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tauri::image::Image;
use tauri::menu::{MenuBuilder, MenuEvent, MenuItemBuilder};
#[cfg(target_os = "macos")]
use tauri::menu::{PredefinedMenuItem, SubmenuBuilder};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::webview::{NewWindowResponse, PageLoadEvent};
use tauri::{App, AppHandle, Manager, WebviewUrl, WebviewWindowBuilder, Window, WindowEvent};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;

/// Etiqueta de la ventana principal.
pub const MAIN_WINDOW_LABEL: &str = "main";

/// Identificador de la bandeja del sistema.
pub const TRAY_ID: &str = "main-tray";

/// Nombre visible de la aplicación en ventana, bandeja y avisos.
const APP_TITLE: &str = "WhatsApp App";

/// Icono PNG de alta densidad para la bandeja.
const TRAY_ICON_PNG: &[u8] = include_bytes!("../../icons/tray/tray@2x.png");

/// Espera máxima antes de mostrar la ventana si la carga de la página no termina.
const FIRST_SHOW_FALLBACK: Duration = Duration::from_secs(4);

const MENU_ID_SHOW: &str = "tray-show";
const MENU_ID_HIDE: &str = "window-hide";
const MENU_ID_RELOAD: &str = "webview-reload";
const MENU_ID_QUIT: &str = "app-quit";

fn claim_first_show(shown: &AtomicBool) -> bool {
    !shown.swap(true, Ordering::AcqRel)
}

fn show_once(window: &tauri::WebviewWindow, shown: &AtomicBool) {
    if claim_first_show(shown) && window.show().is_err() {
        eprintln!("No se pudo mostrar la ventana principal");
    }
}

#[cfg(test)]
mod window_visibility_tests {
    use super::*;

    #[test]
    fn only_first_caller_may_show_window() {
        let shown = AtomicBool::new(false);
        assert!(claim_first_show(&shown));
        assert!(!claim_first_show(&shown));
    }
}

fn open_external(app: &AppHandle, url: &tauri::Url) {
    if app.opener().open_url(url.as_str(), None::<&str>).is_err() {
        eprintln!("No se pudo abrir un enlace externo");
    }
}

/// Crea la ventana principal con WhatsApp Web y su política de navegación.
pub fn create_main_window(app: &App) -> Result<(), Box<dyn std::error::Error>> {
    let url = tauri::Url::parse("https://web.whatsapp.com")
        .map_err(|_| AppError::Internal("URL inicial inválida".into()))?;
    let navigation_app = app.handle().clone();
    let popup_app = app.handle().clone();
    let shown = Arc::new(AtomicBool::new(false));
    let page_shown = Arc::clone(&shown);
    let unread = Arc::new(AtomicU32::new(0));
    let title_unread = Arc::clone(&unread);
    let window = WebviewWindowBuilder::new(app, MAIN_WINDOW_LABEL, WebviewUrl::External(url))
        .title(APP_TITLE)
        .inner_size(1200.0, 800.0)
        .min_inner_size(800.0, 560.0)
        .visible(false)
        .user_agent(webview_user_agent())
        .on_navigation(move |url| match navigation_action(url) {
            LinkAction::Allow => true,
            LinkAction::OpenExternal => {
                open_external(&navigation_app, url);
                false
            }
            LinkAction::Block => false,
        })
        .on_new_window(move |url, _features| {
            if new_window_action(&url) == LinkAction::OpenExternal {
                open_external(&popup_app, &url);
            }
            NewWindowResponse::Deny
        })
        .on_document_title_changed(move |window, title| {
            handle_title_change(&window, &title, &title_unread);
        })
        .on_page_load(move |window, payload| {
            if payload.event() == PageLoadEvent::Finished {
                show_once(&window, &page_shown);
            }
        });
    #[cfg(target_os = "linux")]
    let window = {
        let data_dir = app.path().app_data_dir()?;
        cache::ensure_private_dir(&data_dir)?;
        let profile_dir = data_dir.join("webview");
        cache::ensure_private_dir(&profile_dir)?;
        window.data_directory(profile_dir)
    };
    let window = window.build()?;
    std::thread::spawn(move || {
        std::thread::sleep(FIRST_SHOW_FALLBACK);
        show_once(&window, &shown);
    });
    Ok(())
}

/// Crea la bandeja del sistema con su icono y el menú Mostrar / Recargar / Salir.
pub fn create_tray(app: &App) -> tauri::Result<()> {
    let show = MenuItemBuilder::with_id(MENU_ID_SHOW, "Mostrar").build(app)?;
    let reload = MenuItemBuilder::with_id(MENU_ID_RELOAD, "Recargar").build(app)?;
    let quit = MenuItemBuilder::with_id(MENU_ID_QUIT, "Salir").build(app)?;
    let menu = MenuBuilder::new(app)
        .items(&[&show, &reload, &quit])
        .build()?;
    let icon = Image::from_bytes(TRAY_ICON_PNG)?;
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

/// Registra el menú de la aplicación en macOS: app, edición y atajos nativos.
#[cfg(target_os = "macos")]
pub fn create_app_menu(app: &App) -> tauri::Result<()> {
    let about = PredefinedMenuItem::about(app, Some("Acerca de WhatsApp App"), None)?;
    let hide_app = PredefinedMenuItem::hide(app, Some("Ocultar WhatsApp App"))?;
    let hide_others = PredefinedMenuItem::hide_others(app, Some("Ocultar otras"))?;
    let show_all = PredefinedMenuItem::show_all(app, Some("Mostrar todas"))?;
    let reload = MenuItemBuilder::with_id(MENU_ID_RELOAD, "Recargar")
        .accelerator("CmdOrCtrl+R")
        .build(app)?;
    let hide = MenuItemBuilder::with_id(MENU_ID_HIDE, "Ocultar ventana")
        .accelerator("CmdOrCtrl+W")
        .build(app)?;
    let quit = MenuItemBuilder::with_id(MENU_ID_QUIT, "Salir")
        .accelerator("CmdOrCtrl+Q")
        .build(app)?;
    let app_menu = SubmenuBuilder::new(app, APP_TITLE)
        .item(&about)
        .separator()
        .item(&hide_app)
        .item(&hide_others)
        .item(&show_all)
        .separator()
        .item(&reload)
        .item(&hide)
        .separator()
        .item(&quit)
        .build()?;

    let undo = PredefinedMenuItem::undo(app, Some("Deshacer"))?;
    let redo = PredefinedMenuItem::redo(app, Some("Rehacer"))?;
    let cut = PredefinedMenuItem::cut(app, Some("Cortar"))?;
    let copy = PredefinedMenuItem::copy(app, Some("Copiar"))?;
    let paste = PredefinedMenuItem::paste(app, Some("Pegar"))?;
    let select_all = PredefinedMenuItem::select_all(app, Some("Seleccionar todo"))?;
    let edit_menu = SubmenuBuilder::new(app, "Edición")
        .item(&undo)
        .item(&redo)
        .separator()
        .item(&cut)
        .item(&copy)
        .item(&paste)
        .item(&select_all)
        .build()?;

    let menu = MenuBuilder::new(app)
        .items(&[&app_menu, &edit_menu])
        .build()?;
    app.set_menu(menu)?;
    Ok(())
}

/// En Linux no se instala barra de menú; los atajos quedan en la bandeja.
#[cfg(not(target_os = "macos"))]
pub fn create_app_menu(_app: &App) -> tauri::Result<()> {
    Ok(())
}

fn handle_title_change(window: &tauri::WebviewWindow, title: &str, previous: &AtomicU32) {
    let count = unread_from_title(title);
    let previous_count = previous.swap(count, Ordering::AcqRel);
    update_tray_tooltip(window.app_handle(), count);

    #[cfg(target_os = "macos")]
    {
        let badge = if count == 0 {
            None
        } else {
            Some(i64::from(count))
        };
        let _ = window.set_badge_count(badge);
    }

    if should_notify(previous_count, count, window.is_focused().unwrap_or(false))
        && window
            .app_handle()
            .notification()
            .builder()
            .title(APP_TITLE)
            .body(notification_body(count))
            .show()
            .is_err()
    {
        eprintln!("No se pudo mostrar la notificación");
    }
}

fn update_tray_tooltip(app: &AppHandle, unread: u32) {
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let tooltip = if unread == 0 {
            APP_TITLE.to_string()
        } else {
            format!("{APP_TITLE} · {unread} sin leer")
        };
        let _ = tray.set_tooltip(Some(tooltip));
    }
}

/// Atiende las acciones del menú de aplicación y de la bandeja.
pub fn handle_menu_event(app: &AppHandle, event: MenuEvent) {
    match event.id().as_ref() {
        MENU_ID_SHOW => show_main_window(app),
        MENU_ID_HIDE => hide_main_window(app),
        MENU_ID_RELOAD => reload_main_window(app),
        MENU_ID_QUIT => app.exit(0),
        _ => {}
    }
}

/// Oculta la ventana principal en lugar de cerrarla (la sesión sigue viva).
pub fn handle_window_event(window: &Window, event: &WindowEvent) {
    if window.label() != MAIN_WINDOW_LABEL {
        return;
    }
    if let WindowEvent::CloseRequested { api, .. } = event {
        api.prevent_close();
        let _ = window.hide();
    }
}

/// Muestra y enfoca la ventana principal si existe.
pub fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) {
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn hide_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) {
        let _ = window.hide();
    }
}

fn reload_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) {
        if window.reload().is_err() {
            eprintln!("No se pudo recargar la ventana principal");
        }
    }
}
