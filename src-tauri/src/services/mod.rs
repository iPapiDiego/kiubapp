//! Servicios de negocio, estado en memoria, caché y notificaciones.

pub mod attachment_crypto;
pub mod cache;
pub mod chat_backup;
pub mod drafts;
pub mod failed_attachments;
pub mod failed_epochs;
pub mod failure_report;
pub mod failure_report_store;
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub mod fluidity;
pub mod graphics;
pub mod graphics_plan;
pub mod identity;
pub mod identity_apply;
pub mod lock;
pub mod logout;
#[cfg(target_os = "linux")]
pub mod measure;
pub mod navigation;
pub(crate) mod notification_actions;
mod notification_audio_format;
pub mod notification_delivery;
pub mod notification_details;
mod notification_dnd;
mod notification_events;
pub mod notification_player;
mod notification_retract;
pub mod notification_sounds;
mod notification_state;
mod notification_worker;
pub mod notifications;
mod notifications_call_delivery;
mod notifications_calls;
mod notifications_rules;
pub mod notifications_system;
pub mod session;
pub mod shell;
pub mod split_input;
pub mod startup;
pub mod tray;
#[cfg(test)]
pub mod unread;
pub mod updater;
pub mod voice;
pub mod wa_bridge;
mod wa_bridge_state;
pub mod wa_protocol;
pub mod window;

pub mod data_key;

pub mod storage_reset;
