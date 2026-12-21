//! Ajustes específicos para Linux (WebKitGTK, tray y Secret Service).

use tauri::App;

/// Configuración inicial específica para Linux.
pub fn setup(_app: &App) -> Result<(), Box<dyn std::error::Error>> {
    Ok(())
}

/// Cancel recording when the native GTK window is hidden or iconified.
pub(crate) fn observe_main_window(window: &tauri::Window) -> tauri::Result<()> {
    use gtk::prelude::*;
    use tauri::Manager;

    let native = window.gtk_window()?;
    let app = window.app_handle().clone();
    native.connect_hide(move |_| {
        if let Some(voice) = app.try_state::<crate::services::voice::VoiceService>() {
            voice.set_visible(false);
        }
    });
    let app = window.app_handle().clone();
    native.connect_show(move |_| {
        if let Some(voice) = app.try_state::<crate::services::voice::VoiceService>() {
            voice.set_visible(true);
        }
    });
    let app = window.app_handle().clone();
    native.connect_window_state_event(move |_, event| {
        if event
            .new_window_state()
            .contains(gtk::gdk::WindowState::ICONIFIED)
        {
            if let Some(voice) = app.try_state::<crate::services::voice::VoiceService>() {
                voice.set_visible(false);
            }
        }
        gtk::glib::Propagation::Proceed
    });
    Ok(())
}

/// Limpia datos del almacén WebKitGTK y avisa al completar la operación.
pub fn clear_webview_data(
    webview: tauri::webview::PlatformWebview,
    all: bool,
    finished: impl FnOnce(bool) + Send + 'static,
) {
    use webkit2gtk::{
        gio, glib, WebContextExt, WebViewExt, WebsiteDataManagerExtManual, WebsiteDataTypes,
    };

    let Some(manager) = webview
        .inner()
        .context()
        .and_then(|context| context.website_data_manager())
    else {
        finished(false);
        return;
    };
    let types = if all {
        WebsiteDataTypes::ALL
    } else {
        WebsiteDataTypes::MEMORY_CACHE
            | WebsiteDataTypes::DISK_CACHE
            | WebsiteDataTypes::OFFLINE_APPLICATION_CACHE
    };
    manager.clear(
        types,
        glib::TimeSpan::from_seconds(0),
        None::<&gio::Cancellable>,
        move |result| finished(result.is_ok()),
    );
}

/// Elimina el perfil antiguo cuando no hay una WebView que lo esté usando.
pub(crate) fn clear_legacy_store(root: &std::path::Path) -> std::io::Result<()> {
    use std::io::{Error, ErrorKind};
    let path = root.join("webview");
    let metadata = match std::fs::symlink_metadata(&path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(error),
    };
    if !metadata.is_dir()
        || metadata.file_type().is_symlink()
        || !crate::services::cache::path_is_within_root(&path, root)
    {
        return Err(Error::new(
            ErrorKind::InvalidData,
            "Perfil anterior inválido",
        ));
    }
    std::fs::remove_dir_all(path)
}
