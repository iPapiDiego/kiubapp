//! Comandos IPC expuestos al frontend mediante `#[tauri::command]`.

pub mod app;
pub mod lock;
pub mod notifications;
pub mod shell;
pub mod storage;
pub mod updater;
pub mod wa;
pub mod wa_chat;
pub mod whatsapp;

pub mod wa_conversation;

pub mod wa_media;
pub mod wa_voice;

mod wa_save;

pub mod wa_f5;
