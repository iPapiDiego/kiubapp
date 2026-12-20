//! Ajustes específicos para Linux (WebKitGTK, tray y Secret Service).

use tauri::App;

/// Configuración inicial específica para Linux.
pub fn setup(_app: &App) -> Result<(), Box<dyn std::error::Error>> {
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
