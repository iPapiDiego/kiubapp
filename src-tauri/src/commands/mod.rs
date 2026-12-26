//! Comandos IPC expuestos al frontend mediante `#[tauri::command]`.

pub mod app;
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
pub mod whatsapp;

pub mod wa_actions;
pub mod wa_conversation;
pub mod wa_forward;
pub mod wa_share;

pub mod wa_media;
pub mod wa_people;
pub mod wa_voice;
pub mod wa_waveform;

mod wa_save;

pub mod wa_f5;
