//! Ventana sin decoración del sistema: estilos GTK que quitan la sombra y el filo, y
//! aviso a la interfaz cuando está maximizada o en mosaico (sin esquinas redondas).

use gtk::gdk::WindowState;
use gtk::prelude::*;
use tauri::Manager;

const CSS: &[u8] = b"window.kiub-frameless decoration { box-shadow: none; border: none; margin: 0; }
window.kiub-frameless .titlebar { min-height: 0; padding: 0; margin: 0; border: none; box-shadow: none; background: none; }";

fn flat(state: WindowState) -> bool {
    state.intersects(WindowState::MAXIMIZED | WindowState::FULLSCREEN | WindowState::TILED)
}

/// Orden y lado de los botones según el escritorio.
pub fn button_layout() -> String {
    let layout = gtk::Settings::default()
        .and_then(|settings| settings.gtk_decoration_layout())
        .map(|value| value.to_string())
        .unwrap_or_default();
    crate::services::graphics::button_layout(&layout)
}

/// Prepara la ventana sin decoración. Si algo falla, queda como la deje GTK.
pub fn setup(window: &tauri::Window) {
    let Ok(native) = window.gtk_window() else {
        return;
    };
    let provider = gtk::CssProvider::new();
    if provider.load_from_data(CSS).is_ok() {
        if let Some(screen) = gtk::gdk::Screen::default() {
            gtk::StyleContext::add_provider_for_screen(
                &screen,
                &provider,
                gtk::STYLE_PROVIDER_PRIORITY_APPLICATION,
            );
        }
        native.style_context().add_class("kiub-frameless");
    }
    if super::linux_graphics::web_titlebar() && super::linux_graphics::window_transparency() {
        if let Ok(application) = window.gtk_window() {
            super::linux_blur::set_rounded(&application, true);
        }
    }
    let app = window.app_handle().clone();
    native.connect_window_state_event(move |native, event| {
        let square = flat(event.new_window_state());
        super::linux_blur::set_rounded(native, !square);
        if let Some(shell) = app.get_webview("shell") {
            let _ = shell.eval(format!(
                "document.documentElement.classList.toggle('linux-maximized',{square});\
                 document.documentElement.classList.toggle('linux-rounded',\
                 !{square}&&document.documentElement.classList.contains('linux-titlebar')&&\
                 window.__KIUB_GRAPHICS__?.windowTransparent===true);"
            ));
        }
        gtk::glib::Propagation::Proceed
    });
}
