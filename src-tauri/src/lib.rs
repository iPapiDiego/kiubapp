//! Backend principal de WhatsApp App (Tauri v2).
//!
//! Configura instancia única, directorios locales seguros, caché en memoria,
//! ajustes específicos por plataforma (macOS / Linux) y comandos IPC tipados.

pub mod commands;
pub mod platform;
pub mod services;
pub mod utils;

use services::cache::MemoryCache;
use std::time::Duration;
use tauri::Manager;

/// Capacidad máxima de entradas en la caché en memoria.
const MEMORY_CACHE_CAPACITY: usize = 256;
/// Tiempo de vida por defecto para entradas de la caché en memoria.
const MEMORY_CACHE_TTL: Duration = Duration::from_secs(300);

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
        .manage(MemoryCache::new(MEMORY_CACHE_CAPACITY, MEMORY_CACHE_TTL))
        .setup(|app| {
            platform::apply_platform_setup(app)?;
            if let Ok(data_dir) = app.path().app_data_dir() {
                let _ = services::cache::ensure_private_dir(&data_dir);
            }
            if let Ok(cache_dir) = app.path().app_cache_dir() {
                let _ = services::cache::ensure_private_dir(&cache_dir);
            }
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::app::get_app_info,
            commands::app::clear_app_cache,
            commands::whatsapp::get_whatsapp_config,
            commands::whatsapp::is_allowed_whatsapp_url,
        ]);

    if let Err(err) = builder.run(tauri::generate_context!()) {
        eprintln!("Error al iniciar WhatsApp App: {err}");
    }
}
