//! Ciclo de vida de la ventana principal, bandeja del sistema y menú de aplicación.

#[cfg(target_os = "linux")]
use crate::services::cache;
use crate::services::identity::app_name;
use crate::services::navigation::{
    navigation_action, new_window_action, webview_user_agent, LinkAction,
};
use crate::services::tray::{
    MENU_ID_CLEAR_CACHE, MENU_ID_LOGOUT, MENU_ID_QUIT, MENU_ID_RELOAD, MENU_ID_SHOW,
};
use crate::utils::error::AppError;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tauri::menu::MenuEvent;
#[cfg(target_os = "macos")]
use tauri::menu::{MenuBuilder, MenuItemBuilder, PredefinedMenuItem, SubmenuBuilder};
use tauri::webview::{NewWindowResponse, PageLoadEvent};
use tauri::{
    App, AppHandle, LogicalPosition, LogicalSize, Manager, WebviewUrl, Window, WindowEvent,
};
use tauri_plugin_opener::OpenerExt;

/// Etiqueta de la ventana principal.
pub const MAIN_WINDOW_LABEL: &str = "main";
/// Tamaño mínimo. En Linux es menor para no romper los mosaicos (Hyprland, Sway, i3).
#[cfg(not(target_os = "linux"))]
const MIN_SIZE: (f64, f64) = (800.0, 560.0);
#[cfg(target_os = "linux")]
const MIN_SIZE: (f64, f64) = (640.0, 420.0);
/// Ancho lógico reservado a la barra lateral.
pub const SIDEBAR_WIDTH: f64 = 72.0;

/// Espera máxima antes de mostrar la ventana si la carga de la página no termina.
const FIRST_SHOW_FALLBACK: Duration = Duration::from_secs(4);

const MENU_ID_HIDE: &str = "window-hide";

fn claim_first_show(shown: &AtomicBool) -> bool {
    !shown.swap(true, Ordering::AcqRel)
}

fn show_once(window: &Window, shown: &AtomicBool) {
    if claim_first_show(shown) {
        let _ = window.show();
    }
}

fn open_external(app: &AppHandle, url: &tauri::Url) {
    if app.opener().open_url(url.as_str(), None::<&str>).is_err() {
        eprintln!("No se pudo abrir un enlace externo");
    }
}

/// Crea la ventana principal y el shell local de tamaño completo.
pub fn create_main_window(app: &App) -> Result<(), Box<dyn std::error::Error>> {
    let window_builder = tauri::window::WindowBuilder::new(app, MAIN_WINDOW_LABEL)
        .title(app_name())
        .inner_size(1200.0, 800.0)
        .min_inner_size(MIN_SIZE.0, MIN_SIZE.1)
        .visible(false);
    #[cfg(target_os = "macos")]
    let window_builder = crate::platform::macos_window_builder(window_builder);
    #[cfg(target_os = "linux")]
    crate::platform::linux_graphics::mark_starting();
    #[cfg(target_os = "linux")]
    crate::platform::linux_graphics::arm_fluidity();
    #[cfg(target_os = "linux")]
    let transparent = crate::platform::linux_graphics::window_transparency();
    #[cfg(target_os = "linux")]
    let own_frame = crate::platform::linux_graphics::own_frame();
    #[cfg(target_os = "linux")]
    let window_builder = window_builder
        .transparent(transparent)
        .decorations(!own_frame);
    let window = window_builder.build()?;
    #[cfg(target_os = "linux")]
    crate::platform::observe_main_window(&window)?;
    #[cfg(target_os = "linux")]
    let blur = crate::platform::linux_graphics::setup_blur(&window);
    #[cfg(target_os = "linux")]
    if own_frame {
        crate::platform::linux_window::setup(&window);
    }
    let shown = Arc::new(AtomicBool::new(false));
    let page_shown = Arc::clone(&shown);
    let shell_builder =
        tauri::webview::WebviewBuilder::new("shell", WebviewUrl::App("index.html".into()))
            .on_page_load(move |view, payload| {
                if payload.event() == PageLoadEvent::Finished {
                    show_once(&view.window(), &page_shown);
                }
            });
    #[cfg(target_os = "macos")]
    let shell_builder = crate::platform::macos_shell_builder(shell_builder);
    #[cfg(target_os = "linux")]
    let shell_builder = shell_builder
        .transparent(transparent)
        .initialization_script(crate::platform::linux_graphics::bootstrap(blur));
    let shell = window.add_child(
        shell_builder,
        LogicalPosition::new(0.0, 0.0),
        LogicalSize::new(1200.0, 800.0),
    )?;
    #[cfg(target_os = "linux")]
    crate::platform::linux_graphics::tune_webview(&shell);
    #[cfg(not(target_os = "linux"))]
    let _ = shell;
    std::thread::spawn(move || {
        std::thread::sleep(FIRST_SHOW_FALLBACK);
        show_once(&window, &shown);
    });
    Ok(())
}

/// Conserva la vista web remota para una futura integración de llamadas.
#[allow(dead_code)]
fn create_remote_view(app: &App, window: Window) -> Result<(), Box<dyn std::error::Error>> {
    let url = tauri::Url::parse("https://web.whatsapp.com")
        .map_err(|_| AppError::Internal("URL inicial inválida".into()))?;
    let navigation_app = app.handle().clone();
    let popup_app = app.handle().clone();
    let shown = Arc::new(AtomicBool::new(false));
    let page_shown = Arc::clone(&shown);
    let css = serde_json::to_string(include_str!("../../resources/whatsapp-theme.css"))?;
    let script = format!(
        r#"(()=>{{const css={css}; const install=()=>{{if(!document.head)return; let style=document.getElementById('whatsapp-app-theme'); if(!style){{style=document.createElement('style');style.id='whatsapp-app-theme';document.head.appendChild(style)}} style.textContent=css;}}; if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',install,{{once:true}});else install();}})();"#
    );
    let builder = tauri::webview::WebviewBuilder::new("whatsapp", WebviewUrl::External(url))
        .user_agent(webview_user_agent())
        .initialization_script(script)
        .on_navigation(move |url| match navigation_action(url) {
            LinkAction::Allow => true,
            LinkAction::OpenExternal => {
                open_external(&navigation_app, url);
                false
            }
            LinkAction::Block => false,
        })
        .on_new_window(move |url, _| {
            if new_window_action(&url) == LinkAction::OpenExternal {
                open_external(&popup_app, &url);
            }
            NewWindowResponse::Deny
        })
        .on_page_load(move |view, payload| {
            if payload.event() == PageLoadEvent::Finished {
                if payload.url().as_str() == "about:blank" {
                    crate::services::session::blank_page_loaded(view.app_handle());
                }
                show_once(&view.window(), &page_shown);
            }
        });
    #[cfg(target_os = "linux")]
    let builder = {
        let data_dir = app.path().app_data_dir()?;
        cache::ensure_private_dir(&data_dir)?;
        let profile_dir = data_dir.join("webview");
        cache::ensure_private_dir(&profile_dir)?;
        builder.data_directory(profile_dir)
    };
    let view = window.add_child(
        builder,
        LogicalPosition::new(SIDEBAR_WIDTH, 0.0),
        LogicalSize::new(1200.0 - SIDEBAR_WIDTH, 800.0),
    )?;
    if app
        .state::<crate::services::lock::LockService>()
        .status()?
        .locked
    {
        view.hide()?;
    }
    std::thread::spawn(move || {
        std::thread::sleep(FIRST_SHOW_FALLBACK);
        show_once(&window, &shown);
    });
    Ok(())
}

/// Registra el menú de la aplicación en macOS: app, edición y atajos nativos.
#[cfg(target_os = "macos")]
pub fn create_app_menu(app: &AppHandle) -> tauri::Result<()> {
    let name = app_name();
    let about = PredefinedMenuItem::about(app, Some(&format!("Acerca de {name}")), None)?;
    let hide_app = PredefinedMenuItem::hide(app, Some(&format!("Ocultar {name}")))?;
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
    let app_menu = SubmenuBuilder::new(app, &name)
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
pub fn create_app_menu(_app: &AppHandle) -> tauri::Result<()> {
    Ok(())
}

/// Atiende las acciones del menú de aplicación y de la bandeja.
pub fn handle_menu_event(app: &AppHandle, event: MenuEvent) {
    match event.id().as_ref() {
        MENU_ID_SHOW => show_main_window(app),
        MENU_ID_HIDE => hide_main_window(app),
        MENU_ID_RELOAD => reload_main_window(app),
        MENU_ID_CLEAR_CACHE => {
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                let cache = app.state::<crate::services::cache::MemoryCache>();
                let Some(window) = app.get_webview("shell") else {
                    return;
                };
                if crate::commands::app::clear_app_cache(window, app.clone(), cache)
                    .await
                    .is_err()
                {
                    eprintln!("No se pudo limpiar la caché");
                }
            });
        }
        MENU_ID_LOGOUT => {
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                if let Err(error) = crate::commands::wa::confirm_and_logout(app.clone()).await {
                    crate::services::logout::report_error(&app, &error);
                }
            });
        }
        MENU_ID_QUIT => app.exit(0),
        _ => {}
    }
}

/// Oculta la ventana principal en lugar de cerrarla (la sesión sigue viva).
pub fn handle_window_event(window: &Window, event: &WindowEvent) {
    if window.label() != MAIN_WINDOW_LABEL {
        return;
    }
    if matches!(event, WindowEvent::Destroyed) {
        if let Some(voice) = window
            .app_handle()
            .try_state::<crate::services::voice::VoiceService>()
        {
            voice.set_visible(false);
        }
    }
    if let WindowEvent::Resized(size) = event {
        let scale = window.scale_factor().unwrap_or(1.0);
        let size = size.to_logical::<f64>(scale);
        if let Some(shell) = window.app_handle().get_webview("shell") {
            let _ = shell.set_size(size);
        }
        if let Some(view) = window.app_handle().get_webview("whatsapp") {
            let _ = view.set_position(LogicalPosition::new(SIDEBAR_WIDTH, 0.0));
            let _ = view.set_size(LogicalSize::new(
                (size.width - SIDEBAR_WIDTH).max(0.0),
                size.height,
            ));
        }
    }
    if let WindowEvent::Focused(focused) = event {
        window
            .app_handle()
            .state::<crate::services::lock::LockService>()
            .focus_changed(window.app_handle().clone(), *focused);
        set_window_focused(window.app_handle(), *focused);
        if *focused {
            if let Some(voice) = window
                .app_handle()
                .try_state::<crate::services::voice::VoiceService>()
            {
                voice.set_visible(true);
            }
        }
        if !focused {
            // AppKit hide and window minimization may arrive after focus changes.
            let window = window.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_millis(200)).await;
                if window.is_minimized().unwrap_or(true) || !window.is_visible().unwrap_or(false) {
                    if let Some(voice) = window
                        .app_handle()
                        .try_state::<crate::services::voice::VoiceService>()
                    {
                        voice.set_visible(false);
                    }
                }
            });
        }
    }
    if let WindowEvent::CloseRequested { api, .. } = event {
        api.prevent_close();
        if let Some(voice) = window
            .app_handle()
            .try_state::<crate::services::voice::VoiceService>()
        {
            voice.set_visible(false);
        }
        window
            .app_handle()
            .state::<crate::services::lock::LockService>()
            .focus_changed(window.app_handle().clone(), false);
        set_window_focused(window.app_handle(), false);
        let _ = window.hide();
    }
}

/// Muestra y enfoca la ventana principal si existe.
pub fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_window(MAIN_WINDOW_LABEL) {
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn set_window_focused(app: &AppHandle, focused: bool) {
    if let Some(notifications) =
        app.try_state::<crate::services::notifications::NotificationService>()
    {
        notifications.set_focused(focused);
    }
}

fn hide_main_window(app: &AppHandle) {
    if let Some(voice) = app.try_state::<crate::services::voice::VoiceService>() {
        voice.set_visible(false);
    }
    app.state::<crate::services::lock::LockService>()
        .focus_changed(app.clone(), false);
    set_window_focused(app, false);
    if let Some(window) = app.get_window(MAIN_WINDOW_LABEL) {
        let _ = window.hide();
    }
}

fn reload_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview("shell") {
        if window.reload().is_err() {
            eprintln!("No se pudo recargar la ventana principal");
        }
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
