//! Comandos IPC expuestos al frontend mediante `#[tauri::command]`.

pub mod app;
pub mod chat_backup;
pub mod export;
pub mod failure_report;
pub mod graphics;
pub mod identity;
pub mod lock;
pub mod notification_details;
pub mod notifications;
pub mod shell;
pub mod storage;
pub mod updater;
pub mod wa;
pub mod wa_chat;
pub mod wa_drafts;
pub mod wa_new_chat;
pub mod wa_quick_replies;
pub mod whatsapp;

pub mod wa_actions;
pub mod wa_conversation;
pub mod wa_forward;
pub mod wa_link_preview;
pub mod wa_share;

pub mod wa_media;
pub mod wa_outgoing;
pub mod wa_outgoing_rules;
pub mod wa_people;
pub mod wa_status_photo;
pub mod wa_stickers;
pub mod wa_voice;
pub mod wa_waveform;

mod wa_save;

pub mod wa_f5;

pub mod wa_storage;
