//! Código específico por sistema operativo (macOS y Linux).

use tauri::App;
pub(crate) mod voice_permission;

#[cfg(target_os = "macos")]
mod macos;

#[cfg(target_os = "macos")]
pub(crate) mod official_app;

#[cfg(target_os = "macos")]
mod macos_notification_content;
#[cfg(target_os = "macos")]
pub(crate) mod macos_notifications;
#[cfg(target_os = "macos")]
pub(crate) use macos_notification_content::prune_unused as prune_notification_sounds;

#[cfg(target_os = "linux")]
pub(crate) mod linux_notifications;

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "linux")]
pub(crate) mod linux_blur;
#[cfg(target_os = "linux")]
mod linux_blur_wayland;
#[cfg(target_os = "linux")]
mod linux_clipboard;
#[cfg(target_os = "linux")]
pub(crate) mod linux_graphics;
#[cfg(target_os = "linux")]
mod linux_measure;
#[cfg(target_os = "linux")]
mod linux_pacing;
#[cfg(target_os = "linux")]
mod linux_vblank;
#[cfg(target_os = "linux")]
mod linux_webkit;
#[cfg(target_os = "linux")]
mod linux_wheel;
#[cfg(target_os = "linux")]
pub(crate) mod linux_window;
#[cfg(target_os = "linux")]
pub(crate) use linux_clipboard::copy_image;

#[cfg(target_os = "macos")]
mod macos_dock;
#[cfg(target_os = "macos")]
pub(crate) use macos_dock::set_dock_icon;

#[cfg(any(target_os = "linux", test))]
pub(crate) mod desktop_entry;

#[cfg(target_os = "macos")]
mod macos_share;
#[cfg(target_os = "macos")]
pub(crate) use macos_share::{copy_image, share_file};
#[cfg(target_os = "macos")]
pub(crate) mod macos_quicklook;

#[cfg(target_os = "linux")]
pub(crate) use linux::{clear_legacy_store, observe_main_window};
#[cfg(target_os = "macos")]
pub(crate) use macos::{
    apply_window_material, apply_window_theme, clear_legacy_store, macos_shell_builder,
    macos_window_builder,
};

/// Aplica ajustes iniciales dependientes del sistema operativo.
pub fn apply_platform_setup(app: &App) -> Result<(), Box<dyn std::error::Error>> {
    #[cfg(target_os = "macos")]
    {
        macos::setup(app)?;
    }

    #[cfg(target_os = "linux")]
    {
        linux::setup(app)?;
    }

    let _ = app;
    Ok(())
}

/// Atiende eventos del bucle principal que dependen del sistema operativo.
pub fn handle_run_event(app: &tauri::AppHandle, event: &tauri::RunEvent) {
    #[cfg(target_os = "macos")]
    {
        macos::handle_run_event(app, event);
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (app, event);
}

/// Raíces del sistema que son enlaces simbólicos conocidos solo en macOS
/// (`/tmp`, `/var` y `/etc` apuntan a `/private`).
pub(crate) fn is_system_path_link(path: &std::path::Path) -> bool {
    #[cfg(target_os = "macos")]
    {
        matches!(path.to_str(), Some("/tmp" | "/var" | "/etc"))
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = path;
        false
    }
}

/// Devuelve el identificador de la plataforma actual.
pub fn current_platform() -> &'static str {
    if cfg!(target_os = "macos") {
        "macos"
    } else if cfg!(target_os = "linux") {
        "linux"
    } else {
        "other"
    }
}

/// Solicita el borrado nativo y notifica su resultado al completarse.
pub fn clear_webview_data(
    webview: tauri::webview::PlatformWebview,
    all: bool,
    finished: impl FnOnce(bool) + Send + 'static,
) {
    #[cfg(target_os = "macos")]
    macos::clear_webview_data(webview, all, finished);
    #[cfg(target_os = "linux")]
    linux::clear_webview_data(webview, all, finished);
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        let _ = (webview, all);
        finished(false);
    }
}
