//! Backend principal de KiubApp (Tauri v2).
//!
//! Configura instancia única, directorios locales seguros, caché en memoria,
//! ajustes específicos por plataforma (macOS / Linux) y comandos IPC tipados.

pub mod commands;
pub mod platform;
pub mod services;
pub mod utils;

use services::cache::MemoryCache;
use std::time::Duration;
use tauri::{Emitter, Listener, Manager};

/// Capacidad máxima de entradas en la caché en memoria.
const MEMORY_CACHE_CAPACITY: usize = 256;
/// Tiempo de vida por defecto para entradas de la caché en memoria.
const MEMORY_CACHE_TTL: Duration = Duration::from_secs(300);

/// Punto de entrada de la aplicación Tauri.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Antes de GTK y de crear hilos: variables que WebKitGTK lee al arrancar.
    #[cfg(target_os = "linux")]
    platform::linux_graphics::prepare();
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            services::window::show_main_window(app);
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(MemoryCache::new(MEMORY_CACHE_CAPACITY, MEMORY_CACHE_TTL))
        .manage(services::session::ClearState::default())
        .manage(std::sync::Arc::new(
            services::drafts::DraftService::default(),
        ))
        .manage(services::shell::PanelState::default())
        .manage(commands::wa_media::DroppedFiles::default())
        .manage(commands::wa_status_photo::StatusPhotos::default())
        .on_webview_event(commands::wa_media::capture_drop)
        .on_menu_event(services::window::handle_menu_event)
        .on_window_event(services::window::handle_window_event)
        .setup(|app| {
            platform::apply_platform_setup(app)?;
            for path in [app.path().app_data_dir(), app.path().app_cache_dir()] {
                if path.map_or(true, |path| {
                    services::cache::ensure_private_dir(&path).is_err()
                }) {
                    eprintln!("No se pudo preparar un directorio privado de la aplicación");
                }
            }
            app.manage(std::sync::Arc::new(
                services::failed_epochs::FailedEpochs::new(
                    app.path().app_data_dir()?.join("failed-attachments"),
                ),
            ));
            let _ = app
                .state::<std::sync::Arc<services::failed_epochs::FailedEpochs>>()
                .sweep_opened();
            // Lo primero que escribe en los datos: distingue una instalación anterior.
            app.manage(services::identity::IdentityService::load(
                &app.path().app_data_dir()?,
            ));
            app.state::<services::identity::IdentityService>().publish();
            // La etapa temporal vive en datos privados: borrar la caché no corta una copia.
            let staging_data = app.path().app_data_dir()?;
            app.state::<commands::wa_media::DroppedFiles>()
                .init(&staging_data);
            app.asset_protocol_scope()
                .allow_directory(staging_data.join("wa-media/staged"), true)?;
            app.state::<commands::wa_status_photo::StatusPhotos>()
                .init(&staging_data);
            app.asset_protocol_scope()
                .allow_directory(commands::wa_status_photo::root_path(&staging_data), true)?;
            commands::wa_stickers::purge_imports(&staging_data);
            if let Ok(cache_dir) = app.path().app_cache_dir() {
                commands::wa_media::DroppedFiles::purge_legacy(&cache_dir);
                commands::wa_share::purge_shared(&cache_dir);
            }
            let lock_app = app.handle().clone();
            app.listen_any("app-lock-changed", move |event| {
                if serde_json::from_str::<serde_json::Value>(event.payload())
                    .is_ok_and(|status| status["locked"] == true)
                {
                    lock_app.state::<commands::wa_media::DroppedFiles>().purge();
                    lock_app
                        .state::<commands::wa_status_photo::StatusPhotos>()
                        .purge();
                    if let Ok(data_dir) = lock_app.path().app_data_dir() {
                        commands::wa_stickers::purge_imports(&data_dir);
                    }
                    if let Ok(cache_dir) = lock_app.path().app_cache_dir() {
                        commands::wa_share::purge_shared(&cache_dir);
                    }
                    services::failure_report_store::forget_last_report();
                }
            });
            let data_dir = app.path().app_data_dir()?;
            services::voice::temporary::cleanup(&data_dir)?;
            app.manage(services::voice::VoiceService::new(app.handle().clone()));
            let lock = services::lock::LockService::new(data_dir.join("lock-preferences.json"));
            let lock_status = lock.status()?;
            app.manage(lock);
            let notifications = services::notifications::NotificationService::start(
                app.handle().clone(),
                data_dir.join("notifications.json"),
            );
            let notify_enabled = notifications.preferences().enabled;
            // Arrancar bloqueada: tampoco deben quedar avisos de la sesión anterior.
            if lock_status.locked {
                notifications.retract();
            }
            app.manage(notifications);
            services::notifications_system::setup(app.handle(), notify_enabled);
            let bridge = services::wa_bridge::WaBridge::new();
            bridge.set_failed_epochs(
                app.state::<std::sync::Arc<services::failed_epochs::FailedEpochs>>()
                    .inner()
                    .clone(),
            );
            app.manage(bridge.clone());
            let updater = services::updater::UpdaterService::new(
                data_dir.join("updater.json"),
                services::updater::configured_pubkey(app.handle()),
                app.package_info().version.to_string(),
                tauri_plugin_updater::target().unwrap_or_default(),
            );
            app.manage(updater);
            app.state::<services::updater::UpdaterService>()
                .schedule_checks(app.handle().clone());
            services::window::create_app_menu(app.handle())?;
            services::window::create_main_window(app)?;
            if let Ok(status) = app.state::<services::lock::LockService>().status() {
                let _ = app.emit("app-lock-changed", status);
            }
            services::tray::create_tray(app)?;
            services::identity_apply::apply(app.handle());
            if !(lock_status.keyring_unavailable && lock_status.locked) {
                bridge.ensure_started(app.handle().clone(), data_dir.join("wa"));
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::identity::identity_get,
            commands::identity::identity_set_name,
            commands::identity::identity_set_icon,
            commands::identity::identity_pick_icon,
            commands::identity::identity_reset,
            commands::wa::wa_status,
            commands::wa_storage::wa_storage_status,
            commands::wa_storage::wa_storage_retry,
            commands::wa_storage::wa_storage_start_over,
            commands::chat_backup::wa_backup_status,
            commands::chat_backup::wa_backup_restore,
            commands::chat_backup::wa_backup_skip,
            commands::wa_drafts::wa_draft_generation,
            commands::wa_drafts::wa_draft_update,
            commands::wa_drafts::wa_draft_get,
            commands::wa_quick_replies::wa_quick_replies_list,
            commands::wa_quick_replies::wa_quick_reply_save,
            commands::wa_quick_replies::wa_quick_reply_delete,
            commands::wa_quick_replies::wa_quick_reply_order,
            commands::wa_media::failed::wa_failed_attachments,
            commands::wa::wa_pair_qr,
            commands::wa::wa_pair_phone,
            commands::wa::wa_logout,
            commands::wa::wa_chats_list,
            commands::wa_new_chat::wa_new_chat,
            commands::wa::wa_chat_avatar,
            commands::wa_chat::wa_chat_action,
            commands::wa_chat::wa_chat_info,
            commands::wa_chat::wa_chat_avatar_full,
            commands::wa_people::wa_person_info,
            commands::wa_actions::wa_edit_message,
            commands::wa_actions::wa_delete_message,
            commands::wa_actions::wa_pin_message,
            commands::wa_actions::wa_message_info,
            commands::wa_actions::wa_chat_permissions,
            commands::wa_forward::wa_forward,
            commands::wa_forward::wa_forward_blocked,
            commands::wa_forward::wa_send_private_reply,
            commands::wa_share::wa_copy_image,
            commands::wa_share::wa_share_media,
            commands::wa_people::wa_messages_by_sender,
            commands::wa_people::wa_resolve_mentions,
            commands::wa_f5::wa_profile_get,
            commands::wa_f5::wa_profile_set_name,
            commands::wa_f5::wa_profile_set_about,
            commands::wa_f5::wa_profile_qr,
            commands::wa_f5::wa_profile_qr_revoke,
            commands::wa_f5::wa_pick_profile_photo,
            commands::wa_f5::wa_statuses_list,
            commands::wa_f5::wa_status_seen,
            commands::wa_f5::wa_status_reply,
            commands::wa_f5::wa_status_post_text,
            commands::wa_f5::wa_communities_list,
            commands::wa_f5::wa_calls_list,
            commands::wa_f5::wa_calls_chat,
            commands::wa_f5::wa_call_reject,
            commands::wa_f5::wa_official_app_installed,
            commands::wa_f5::wa_open_official_call,
            commands::wa_media::wa_message_thumb,
            commands::wa_media::wa_gallery_list,
            commands::wa_media::wa_starred_list,
            commands::wa_media::wa_star,
            commands::wa_media::drop_files::wa_enqueue_dropped,
            commands::wa_media::drop_files::wa_send_dropped,
            commands::wa_media::drop_files::wa_clear_dropped,
            commands::wa_media::drop_files::wa_set_drop_target,
            commands::wa_media::drop_files::wa_set_split_panels,
            commands::wa_media::drop_files::wa_pick_attachments,
            commands::wa_media::drop_files::wa_paste_attachment,
            commands::wa_media::drop_files::wa_remove_attachment,
            commands::wa_media::drop_files::wa_retry_attachment,
            commands::wa_media::drop_files::wa_discard_attachment,
            commands::wa_media::wa_media_open,
            commands::wa_waveform::wa_audio_waveform,
            commands::wa_media::wa_media_save_as,
            commands::wa_media::wa_open_document,
            commands::wa_media::wa_document_preview,
            commands::wa_voice::wa_voice_start,
            commands::wa_voice::wa_voice_pause,
            commands::wa_voice::wa_voice_resume,
            commands::wa_voice::wa_voice_cancel,
            commands::wa_voice::wa_voice_send,
            commands::wa_voice::wa_voice_status,
            commands::wa_conversation::wa_messages_list,
            commands::wa_conversation::wa_messages_search,
            commands::wa_conversation::wa_messages_around,
            commands::wa_conversation::wa_messages_older,
            commands::wa_conversation::wa_send_text,
            commands::wa_conversation::wa_link_preview,
            commands::wa_link_preview::wa_cancel_link_preview,
            commands::wa_conversation::wa_react,
            commands::wa_conversation::wa_mark_read,
            commands::wa_conversation::wa_subscribe_presence,
            commands::wa_conversation::wa_set_presence,
            commands::wa_conversation::wa_set_typing,
            commands::wa_conversation::wa_open_link,
            commands::shell::show_panel,
            commands::shell::set_window_theme,
            commands::shell::set_window_material,
            commands::export::export_print,
            commands::export::export_photo_cached,
            commands::graphics::graphics_status,
            commands::graphics::set_graphics_mode,
            commands::graphics::set_titlebar_style,
            commands::graphics::set_graphics_test,
            commands::graphics::set_window_blur,
            commands::graphics::set_window_transparency,
            commands::graphics::set_fluid_scrolling,
            commands::graphics::confirm_startup,
            commands::graphics::quit_app,
            commands::lock::lock_status,
            commands::lock::enable_pin,
            commands::lock::change_pin,
            commands::lock::disable_pin,
            commands::lock::unlock,
            commands::lock::lock_now,
            commands::lock::set_lock_timeout,
            commands::lock::retry_lock,
            commands::notifications::get_notification_preferences,
            commands::notifications::set_notification_preferences,
            commands::notifications::wa_set_active_chat,
            commands::notifications::get_presentation_mode,
            commands::notifications::set_presentation_mode,
            commands::notifications::get_notification_status,
            commands::notification_details::send_test_notification,
            commands::notification_details::get_notification_details,
            commands::notification_details::set_notification_details,
            commands::notification_details::set_chat_notification_sound,
            commands::notification_details::set_notification_read_receipts,
            commands::notification_details::preview_notification_sound,
            commands::notification_details::import_notification_sound,
            commands::notification_details::remove_notification_sound,
            commands::notifications::open_notification_settings,
            commands::notifications::take_notification_chat,
            commands::app::get_app_info,
            commands::app::clear_app_cache,
            commands::app::logout_and_clear_data,
            commands::failure_report::failure_report,
            commands::failure_report::record_failure,
            commands::failure_report::save_failure_report,
            commands::failure_report::forget_failure_report,
            commands::storage::storage_usage,
            commands::storage::wa_free_memory,
            commands::updater::updater_status,
            commands::updater::updater_save_token,
            commands::updater::updater_clear_token,
            commands::updater::updater_check,
            commands::updater::updater_install,
            commands::updater::updater_open_release_page,
            commands::updater::updater_restart,
            commands::updater::updater_set_check_on_startup,
            commands::updater::updater_set_auto_update,
            commands::whatsapp::get_whatsapp_config,
            commands::whatsapp::is_allowed_whatsapp_url,
            commands::wa_outgoing::wa_send_poll,
            commands::wa_outgoing::wa_vote_poll,
            commands::wa_outgoing::wa_send_location,
            commands::wa_outgoing::wa_open_location,
            commands::wa_outgoing::wa_contacts_preview,
            commands::wa_outgoing::wa_send_contacts,
            commands::wa_outgoing::wa_send_sticker,
            commands::wa_outgoing::wa_retry_message,
            commands::wa_stickers::wa_sticker_list,
            commands::wa_stickers::wa_sticker_open,
            commands::wa_stickers::wa_sticker_import,
            commands::wa_stickers::wa_sticker_set_saved,
            commands::wa_stickers::wa_sticker_save_message,
            commands::wa_status_photo::wa_status_photo_pick,
            commands::wa_status_photo::wa_status_photo_clear,
            commands::wa_status_photo::wa_status_post_photo,
            commands::wa_status_photo::wa_status_delete,
        ]);

    match builder.build(tauri::generate_context!()) {
        Ok(app) => app.run(|app_handle, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                app_handle
                    .state::<services::updater::UpdaterService>()
                    .wait_for_install(std::time::Duration::from_secs(60));
                app_handle
                    .state::<std::sync::Arc<services::failed_epochs::FailedEpochs>>()
                    .wait_for_copies(std::time::Duration::from_secs(10));
                app_handle.state::<services::voice::VoiceService>().cancel();
                app_handle
                    .state::<commands::wa_media::DroppedFiles>()
                    .purge();
                app_handle
                    .state::<commands::wa_status_photo::StatusPhotos>()
                    .purge();
                if let Ok(data_dir) = app_handle.path().app_data_dir() {
                    commands::wa_stickers::purge_imports(&data_dir);
                }
                let bridge = app_handle
                    .state::<std::sync::Arc<services::wa_bridge::WaBridge>>()
                    .inner()
                    .clone();
                let flushed = app_handle
                    .state::<std::sync::Arc<services::drafts::DraftService>>()
                    .inner()
                    .flush_exit(bridge.clone());
                if flushed {
                    bridge.shutdown();
                } else {
                    bridge.shutdown_without_request();
                }
            }
            platform::handle_run_event(app_handle, &event);
        }),
        Err(_) => eprintln!("Error al iniciar KiubApp"),
    }
}
