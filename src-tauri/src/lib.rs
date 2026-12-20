//! Backend principal de WhatsApp App (Tauri v2).
//!
//! Configura instancia única, directorios locales seguros, caché en memoria,
//! ajustes específicos por plataforma (macOS / Linux) y comandos IPC tipados.

pub mod commands;
pub mod platform;
pub mod services;
pub mod utils;

use services::cache::MemoryCache;
use services::navigation::{navigation_action, new_window_action, webview_user_agent, LinkAction};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use std::time::Duration;
use tauri::webview::{NewWindowResponse, PageLoadEvent};
use tauri::Manager;
use tauri::{WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_opener::OpenerExt;

/// Capacidad máxima de entradas en la caché en memoria.
const MEMORY_CACHE_CAPACITY: usize = 256;
/// Tiempo de vida por defecto para entradas de la caché en memoria.
const MEMORY_CACHE_TTL: Duration = Duration::from_secs(300);

fn claim_first_show(shown: &AtomicBool) -> bool {
    !shown.swap(true, Ordering::AcqRel)
}

fn show_once(window: &tauri::WebviewWindow, shown: &AtomicBool) {
    if claim_first_show(shown) && window.show().is_err() {
        eprintln!("No se pudo mostrar la ventana principal");
    }
}

/// Punto de entrada de la aplicación Tauri.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_opener::init())
        .manage(MemoryCache::new(MEMORY_CACHE_CAPACITY, MEMORY_CACHE_TTL))
        .setup(|app| {
            platform::apply_platform_setup(app)?;
            for path in [app.path().app_data_dir(), app.path().app_cache_dir()] {
                if path.map_or(true, |path| {
                    services::cache::ensure_private_dir(&path).is_err()
                }) {
                    eprintln!("No se pudo preparar un directorio privado de la aplicación");
                }
            }
            let url = tauri::Url::parse("https://web.whatsapp.com")
                .map_err(|_| utils::error::AppError::Internal("URL inicial inválida".into()))?;
            let navigation_app = app.handle().clone();
            let popup_app = app.handle().clone();
            let shown = Arc::new(AtomicBool::new(false));
            let page_shown = Arc::clone(&shown);
            let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url))
                .title("WhatsApp App")
                .inner_size(1200.0, 800.0)
                .min_inner_size(800.0, 560.0)
                .visible(false)
                .user_agent(webview_user_agent())
                .on_navigation(move |url| match navigation_action(url) {
                    LinkAction::Allow => true,
                    LinkAction::OpenExternal => {
                        if navigation_app
                            .opener()
                            .open_url(url.as_str(), None::<&str>)
                            .is_err()
                        {
                            eprintln!("No se pudo abrir un enlace externo");
                        }
                        false
                    }
                    LinkAction::Block => false,
                })
                .on_new_window(move |url, _features| {
                    if new_window_action(&url) == LinkAction::OpenExternal
                        && popup_app
                            .opener()
                            .open_url(url.as_str(), None::<&str>)
                            .is_err()
                    {
                        eprintln!("No se pudo abrir un enlace externo");
                    }
                    NewWindowResponse::Deny
                })
                .on_page_load(move |window, payload| {
                    if payload.event() == PageLoadEvent::Finished {
                        show_once(&window, &page_shown);
                    }
                });
            #[cfg(target_os = "linux")]
            let window = {
                let data_dir = app.path().app_data_dir()?;
                services::cache::ensure_private_dir(&data_dir)?;
                let profile_dir = data_dir.join("webview");
                services::cache::ensure_private_dir(&profile_dir)?;
                window.data_directory(profile_dir)
            };
            let window = window.build()?;
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_secs(4));
                show_once(&window, &shown);
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::app::get_app_info,
            commands::app::clear_app_cache,
            commands::whatsapp::get_whatsapp_config,
            commands::whatsapp::is_allowed_whatsapp_url,
        ]);

    if builder.run(tauri::generate_context!()).is_err() {
        eprintln!("Error al iniciar WhatsApp App");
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
