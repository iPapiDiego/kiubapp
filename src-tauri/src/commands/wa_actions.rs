//! Acciones sobre un mensaje: editar, eliminar, fijar e información. Los plazos
//! y permisos los decide el sidecar; aquí se valida la forma de lo que llega.
use super::wa::{authorize, request};
use crate::{
    services::wa_protocol::{valid_chat_jid, valid_writable_chat_jid},
    utils::error::{AppError, AppResult},
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager, Webview};

fn valid_target(chat_jid: &str, message_id: &str) -> bool {
    valid_writable_chat_jid(chat_jid) && !message_id.is_empty() && message_id.len() <= 256
}

fn invalid() -> AppError {
    AppError::InvalidInput("Parámetros inválidos".into())
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct EditParams {
    chat_jid: String,
    message_id: String,
    text: String,
    /// Segundos Unix del envío; solo sirve para el plazo, no se reenvía.
    #[serde(skip_serializing)]
    sent_at: i64,
}

/// Plazo de edición de la app oficial; el sidecar lo comprueba con su propia copia.
const EDIT_WINDOW_S: i64 = 15 * 60;

impl EditParams {
    fn in_window(&self, now: i64) -> bool {
        now.saturating_sub(self.sent_at) < EDIT_WINDOW_S
    }

    fn valid(&self) -> bool {
        valid_target(&self.chat_jid, &self.message_id)
            && !self.text.trim().is_empty()
            && self.text.chars().count() <= 65536
    }
}

#[derive(Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DeleteScope {
    Me,
    Everyone,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DeleteParams {
    chat_jid: String,
    message_id: String,
    scope: DeleteScope,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PinParams {
    chat_jid: String,
    message_id: String,
    duration_s: u32,
}

impl PinParams {
    /// 0 quita el fijado; el resto son 24 h y 7 días.
    fn valid(&self) -> bool {
        valid_target(&self.chat_jid, &self.message_id)
            && matches!(self.duration_s, 0 | 86_400 | 604_800)
    }
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct InfoParams {
    chat_jid: String,
    message_id: String,
    read_receipts: bool,
}

/// Edita un texto o un pie propios.
#[tauri::command]
pub async fn wa_edit_message(
    window: Webview,
    app: AppHandle,
    params: EditParams,
) -> AppResult<Value> {
    authorize(&window, &app)?;
    if !params.valid() {
        return Err(invalid());
    }
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_secs() as i64);
    if !params.in_window(now) {
        return Err(AppError::InvalidInput(
            "Ha pasado el plazo para editar".into(),
        ));
    }
    request(app, "edit_message", json!(params)).await
}

/// Elimina un mensaje para mí o para todos.
#[tauri::command]
pub async fn wa_delete_message(
    window: Webview,
    app: AppHandle,
    params: DeleteParams,
) -> AppResult<Value> {
    authorize(&window, &app)?;
    if !valid_target(&params.chat_jid, &params.message_id) {
        return Err(invalid());
    }
    let result = request(app.clone(), "delete_message", json!(params)).await?;
    // Una copia preparada para compartir no debe sobrevivir al borrado.
    if let Ok(cache) = app.path().app_cache_dir() {
        super::wa_share::purge_shared(&cache);
    }
    Ok(result)
}

/// Fija o quita el fijado de un mensaje.
#[tauri::command]
pub async fn wa_pin_message(
    window: Webview,
    app: AppHandle,
    params: PinParams,
) -> AppResult<Value> {
    authorize(&window, &app)?;
    if !params.valid() {
        return Err(invalid());
    }
    request(app, "pin_message", json!(params)).await
}

/// Envío, entrega, lectura y reproducción de un mensaje propio.
#[tauri::command]
pub async fn wa_message_info(
    window: Webview,
    app: AppHandle,
    params: InfoParams,
) -> AppResult<Value> {
    authorize(&window, &app)?;
    if !valid_target(&params.chat_jid, &params.message_id) {
        return Err(invalid());
    }
    request(app, "message_info", json!(params)).await
}

/// Si la cuenta administra el chat y si puede fijar en él.
#[tauri::command]
pub async fn wa_chat_permissions(
    window: Webview,
    app: AppHandle,
    chat_jid: String,
) -> AppResult<Value> {
    authorize(&window, &app)?;
    if !valid_chat_jid(&chat_jid) || !valid_writable_chat_jid(&chat_jid) {
        return Err(invalid());
    }
    request(app, "chat_permissions", json!({ "chat_jid": chat_jid })).await
}

#[cfg(test)]
mod tests {
    use super::*;

    const CHAT: &str = "1@s.whatsapp.net";

    #[test]
    fn validates_edit_and_pin() {
        let edit = |chat: &str, text: &str| EditParams {
            chat_jid: chat.into(),
            message_id: "A".into(),
            text: text.into(),
            sent_at: 1_000,
        };
        assert!(edit(CHAT, "hola").valid());
        assert!(!edit(CHAT, "  ").valid());
        assert!(!edit("1@newsletter", "hola").valid());
        let pin = |duration_s| PinParams {
            chat_jid: CHAT.into(),
            message_id: "A".into(),
            duration_s,
        };
        for duration in [0, 86_400, 604_800] {
            assert!(pin(duration).valid());
        }
        assert!(!pin(60).valid() && !pin(2_592_000).valid());
        assert!(edit(CHAT, "hola").in_window(1_000 + EDIT_WINDOW_S - 1));
        assert!(!edit(CHAT, "hola").in_window(1_000 + EDIT_WINDOW_S));
        let sent = json!(edit(CHAT, "hola"));
        assert!(
            sent.get("sent_at").is_none(),
            "el sidecar rechaza campos extra"
        );
    }

    #[test]
    fn delete_scope_is_closed() {
        let parse = |scope: &str| {
            serde_json::from_value::<DeleteParams>(
                json!({"chat_jid": CHAT, "message_id": "A", "scope": scope}),
            )
        };
        assert!(parse("me").is_ok() && parse("everyone").is_ok());
        assert!(parse("all").is_err());
    }
}
