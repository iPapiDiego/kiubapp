//! Acciones sobre chats y datos del panel de información; solo la shell desbloqueada.
use super::wa::{authorize, request};
use crate::{
    services::wa_protocol::{valid_chat_jid, valid_writable_chat_jid},
    utils::error::{AppError, AppResult},
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Webview};

/// Acciones sobre un chat que se confirman con WhatsApp.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ChatAction {
    Mute,
    Unmute,
    Pin,
    Unpin,
    Archive,
    Unarchive,
    MarkRead,
    MarkUnread,
}

/// Silencios admitidos en segundos: 8 horas y 1 semana; `None` es siempre.
const MUTE_DURATIONS: [u32; 2] = [28_800, 604_800];

fn valid_action(jid: &str, action: ChatAction, duration_s: Option<u32>) -> bool {
    valid_writable_chat_jid(jid)
        && duration_s.is_none_or(|s| action == ChatAction::Mute && MUTE_DURATIONS.contains(&s))
}

fn invalid() -> AppError {
    AppError::InvalidInput("Parámetros de chat inválidos".into())
}

/// Añade `read_receipts:false` a una orden que puede enviar un visto. Activadas o
/// sin dato no viaja nada: el sidecar mantiene el comportamiento normal.
pub(crate) fn with_receipts(mut args: Value, read_receipts: Option<bool>) -> Value {
    if read_receipts == Some(false) {
        args["read_receipts"] = Value::Bool(false);
    }
    args
}

async fn execute(
    window: &Webview,
    app: &AppHandle,
    cmd: &'static str,
    args: Value,
) -> AppResult<Value> {
    authorize(window, app)?;
    let data = request(app.clone(), cmd, args).await?;
    authorize(window, app)?;
    Ok(data)
}

/// Silencia, fija, archiva o marca un chat; el resultado llega como `wa://chat-upsert`.
#[tauri::command]
pub async fn wa_chat_action(
    window: Webview,
    app: AppHandle,
    chat_jid: String,
    action: ChatAction,
    duration_s: Option<u32>,
    read_receipts: Option<bool>,
) -> AppResult<Value> {
    if !valid_action(&chat_jid, action, duration_s) {
        return Err(invalid());
    }
    let mut args = json!({"chat_jid":chat_jid,"action":action,"duration_s":duration_s});
    if action == ChatAction::MarkRead {
        args = with_receipts(args, read_receipts);
    }
    execute(&window, &app, "chat_action", args).await
}

/// Datos del panel de un chat; `about` y `member_count` pueden ser nulos.
#[tauri::command]
pub async fn wa_chat_info(
    window: Webview,
    app: AppHandle,
    chat_jid: String,
    local_only: Option<bool>,
) -> AppResult<Value> {
    if !valid_chat_jid(&chat_jid) {
        return Err(invalid());
    }
    let mut args = json!({"chat_jid":chat_jid});
    if let Some(local_only) = local_only {
        args["local_only"] = json!(local_only);
    }
    let mut info = execute(&window, &app, "chat_info", args).await?;
    crate::commands::wa_people::bound_people(&mut info);
    Ok(info)
}

/// Foto de perfil grande desde la caché privada del sidecar.
#[tauri::command]
pub async fn wa_chat_avatar_full(window: Webview, app: AppHandle, jid: String) -> AppResult<Value> {
    if !valid_chat_jid(&jid) {
        return Err(invalid());
    }
    execute(&window, &app, "chat_avatar_full", json!({"chat_jid":jid})).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_jid_action_and_duration() {
        let jid = "123@s.whatsapp.net";
        for duration in [None, Some(28_800), Some(604_800)] {
            assert!(valid_action(jid, ChatAction::Mute, duration));
        }
        assert!(!valid_action(jid, ChatAction::Mute, Some(60)));
        assert!(!valid_action(jid, ChatAction::Pin, Some(28_800)));
        assert!(valid_action("123@g.us", ChatAction::Archive, None));
        assert!(!valid_action("123@newsletter", ChatAction::Pin, None));
        assert!(!valid_action("x", ChatAction::Pin, None));
    }

    #[test]
    fn only_disabled_read_receipts_travel_to_the_sidecar() {
        for keep in [None, Some(true)] {
            assert_eq!(with_receipts(json!({"a":1}), keep), json!({"a":1}));
        }
        assert_eq!(
            with_receipts(json!({"a":1}), Some(false)),
            json!({"a":1,"read_receipts":false})
        );
    }

    #[test]
    fn serializes_actions_as_the_sidecar_expects() {
        assert_eq!(json!(ChatAction::MarkUnread), json!("mark_unread"));
        assert!(serde_json::from_value::<ChatAction>(json!("delete")).is_err());
    }
}
