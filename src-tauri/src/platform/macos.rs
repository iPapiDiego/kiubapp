//! Ajustes específicos para macOS (WKWebView, dock, menús y Keychain).

use tauri::{App, AppHandle, RunEvent};

/// Configuración inicial específica para macOS.
pub fn setup(_app: &App) -> Result<(), Box<dyn std::error::Error>> {
    use objc2_foundation::{ns_string, NSUserDefaults};

    let defaults = NSUserDefaults::standardUserDefaults();
    defaults.setBool_forKey(true, ns_string!("ApplePersistenceIgnoreState"));
    defaults.setBool_forKey(false, ns_string!("NSQuitAlwaysKeepsWindows"));
    Ok(())
}

/// Prepara la ventana transparente con material nativo de macOS.
pub(crate) fn macos_window_builder(
    builder: tauri::window::WindowBuilder<'_, tauri::Wry, tauri::App>,
) -> tauri::window::WindowBuilder<'_, tauri::Wry, tauri::App> {
    use tauri::window::{Effect, EffectsBuilder};

    builder
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true)
        .transparent(true)
        .effects(
            EffectsBuilder::new()
                .effect(Effect::UnderWindowBackground)
                .build(),
        )
}

/// Deja pasar el material nativo a través de la webview local.
pub(crate) fn macos_shell_builder(
    builder: tauri::webview::WebviewBuilder<tauri::Wry>,
) -> tauri::webview::WebviewBuilder<tauri::Wry> {
    builder.transparent(true)
}

/// Muestra y enfoca la ventana principal cuando macOS reabre la aplicación desde el Dock.
pub fn handle_run_event(app: &AppHandle, event: &RunEvent) {
    if let RunEvent::Reopen { .. } = event {
        crate::services::window::show_main_window(app);
    }
}

/// Limpia los tipos solicitados en el almacén de WKWebView y avisa al terminar.
pub fn clear_webview_data(
    webview: tauri::webview::PlatformWebview,
    all: bool,
    finished: impl FnOnce(bool) + Send + 'static,
) {
    use block2::RcBlock;
    use objc2::MainThreadMarker;
    use objc2_foundation::{NSDate, NSSet};
    use objc2_web_kit::{
        WKWebView, WKWebsiteDataStore, WKWebsiteDataTypeDiskCache, WKWebsiteDataTypeMemoryCache,
        WKWebsiteDataTypeOfflineWebApplicationCache,
    };
    use std::sync::Mutex;

    let Some(mtm) = MainThreadMarker::new() else {
        finished(false);
        return;
    };
    // Tauri garantiza que with_webview ejecuta este cierre en el hilo principal
    // y entrega un WKWebView válido durante el cierre.
    unsafe {
        let Some(view) = (webview.inner() as *const WKWebView).as_ref() else {
            finished(false);
            return;
        };
        let store = view.configuration().websiteDataStore();
        let types = if all {
            WKWebsiteDataStore::allWebsiteDataTypes(mtm)
        } else {
            NSSet::from_slice(&[
                WKWebsiteDataTypeDiskCache,
                WKWebsiteDataTypeMemoryCache,
                WKWebsiteDataTypeOfflineWebApplicationCache,
            ])
        };
        let callback = Mutex::new(Some(finished));
        let block = RcBlock::new(move || {
            if let Ok(mut callback) = callback.lock() {
                if let Some(callback) = callback.take() {
                    callback(true);
                }
            }
        });
        let since = NSDate::dateWithTimeIntervalSince1970(0.0);
        store.removeDataOfTypes_modifiedSince_completionHandler(&types, &since, &block);
    }
}

/// Limpia el almacén WKWebView compartido sin crear la vista antigua.
pub(crate) fn clear_legacy_store(finished: impl FnOnce(bool) + Send + 'static) {
    use block2::RcBlock;
    use objc2::MainThreadMarker;
    use objc2_foundation::NSDate;
    use objc2_web_kit::WKWebsiteDataStore;
    use std::sync::Mutex;
    let Some(mtm) = MainThreadMarker::new() else {
        finished(false);
        return;
    };
    // El llamador usa run_on_main_thread; el almacén predeterminado es el que usaba la vista antigua.
    unsafe {
        let store = WKWebsiteDataStore::defaultDataStore(mtm);
        let types = WKWebsiteDataStore::allWebsiteDataTypes(mtm);
        let callback = Mutex::new(Some(finished));
        let block = RcBlock::new(move || {
            if let Ok(mut callback) = callback.lock() {
                if let Some(callback) = callback.take() {
                    callback(true);
                }
            }
        });
        let since = NSDate::dateWithTimeIntervalSince1970(0.0);
        store.removeDataOfTypes_modifiedSince_completionHandler(&types, &since, &block);
    }
}
