//! Comandos de conversación disponibles únicamente desde el shell desbloqueado.
use crate::{
    commands::{
        wa::{authorize, request},
        wa_chat::with_receipts,
    },
    services::{
        lock::LockService,
        wa_protocol::{valid_chat_jid, valid_writable_chat_jid},
    },
    utils::error::{AppError, AppResult},
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager, Webview};
use tauri_plugin_opener::OpenerExt;

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MessagesListParams {
    chat_jid: String,
    limit: u16,
    before: Option<String>,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MessagesSearchParams {
    chat_jid: String,
    text: String,
    limit: u16,
    before: Option<String>,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MessagesAroundParams {
    chat_jid: String,
    message_id: String,
    limit: u16,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SendTextParams {
    chat_jid: String,
    text: String,
    reply_to: Option<String>,
    client_id: String,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ReactionParams {
    chat_jid: String,
    message_id: String,
    emoji: String,
}
fn invalid() -> AppError {
    AppError::InvalidInput("Parámetros inválidos".into())
}
fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 256
}
impl MessagesListParams {
    fn valid(&self) -> bool {
        valid_chat_jid(&self.chat_jid)
            && (1..=100).contains(&self.limit)
            && self.before.as_ref().is_none_or(|v| v.len() <= 2048)
    }
}
impl SendTextParams {
    /// Base de validación que conservan las pruebas existentes; el comando usa `SendTextRequest`.
    #[allow(dead_code)]
    fn valid(&self) -> bool {
        valid_send_text(
            &self.chat_jid,
            &self.text,
            self.reply_to.as_ref(),
            &self.client_id,
        )
    }
}
const MAX_MENTIONS: usize = 50;
fn valid_send_text(chat_jid: &str, text: &str, reply_to: Option<&String>, client_id: &str) -> bool {
    valid_writable_chat_jid(chat_jid)
        && (1..=65536).contains(&text.chars().count())
        && reply_to.is_none_or(|v| valid_id(v))
        && uuid::Uuid::parse_str(client_id).is_ok_and(|v| v.to_string() == client_id)
}
fn valid_mention_jid(raw: &str) -> bool {
    let Some((user, server)) = raw.split_once('@') else {
        return false;
    };
    (5..=20).contains(&user.len())
        && user.bytes().all(|c| c.is_ascii_digit())
        && matches!(server, "s.whatsapp.net" | "lid")
}
pub(crate) fn valid_send_mentions(chat_jid: &str, mentions: &[String]) -> bool {
    mentions.is_empty()
        || (chat_jid.ends_with("@g.us")
            && mentions.len() <= MAX_MENTIONS
            && mentions.iter().all(|jid| valid_mention_jid(jid)))
}
#[derive(serde::Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct SendTextRequest {
    chat_jid: String,
    text: String,
    reply_to: Option<String>,
    client_id: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    mentions: Vec<String>,
    #[serde(
        default,
        deserialize_with = "super::wa_link_preview::deserialize_optional_token",
        skip_serializing_if = "Option::is_none"
    )]
    link_preview_token: Option<String>,
}

#[cfg(test)]
pub type SendTextWithPreview = SendTextRequest;

pub(super) fn valid_preview_token(token: Option<&str>) -> bool {
    token.is_none_or(|s| uuid::Uuid::parse_str(s).is_ok_and(|id| id.to_string() == s))
}

impl SendTextRequest {
    fn valid(&self) -> bool {
        valid_send_text(
            &self.chat_jid,
            &self.text,
            self.reply_to.as_ref(),
            &self.client_id,
        ) && valid_send_mentions(&self.chat_jid, &self.mentions)
            && valid_preview_token(self.link_preview_token.as_deref())
    }
}
impl ReactionParams {
    fn valid(&self) -> bool {
        valid_writable_chat_jid(&self.chat_jid)
            && valid_id(&self.message_id)
            && self.emoji.chars().count() <= 8
    }
}
async fn execute(
    window: Webview,
    app: AppHandle,
    cmd: &'static str,
    args: Value,
) -> AppResult<Value> {
    authorize(&window, &app)?;
    let out = request(app.clone(), cmd, args).await?;
    authorize(&window, &app)?;
    Ok(out)
}
#[tauri::command]
pub async fn wa_messages_list(
    window: Webview,
    app: AppHandle,
    params: MessagesListParams,
) -> AppResult<Value> {
    if !params.valid() {
        return Err(invalid());
    };
    execute(window, app, "messages_list", json!(params)).await
}
/// Busca texto o pies de foto en el historial local de un chat.
#[tauri::command]
pub async fn wa_messages_search(
    window: Webview,
    app: AppHandle,
    mut params: MessagesSearchParams,
) -> AppResult<Value> {
    params.text = params.text.trim().to_owned();
    if !valid_chat_jid(&params.chat_jid)
        || !(2..=100).contains(&params.text.chars().count())
        || !(1..=100).contains(&params.limit)
        || params.before.as_ref().is_some_and(|v| v.len() > 2048)
    {
        return Err(invalid());
    }
    execute(window, app, "messages_search", json!(params)).await
}
/// Carga un tramo local alrededor de un mensaje almacenado.
#[tauri::command]
pub async fn wa_messages_around(
    window: Webview,
    app: AppHandle,
    params: MessagesAroundParams,
) -> AppResult<Value> {
    if !valid_chat_jid(&params.chat_jid)
        || !valid_id(&params.message_id)
        || !(1..=100).contains(&params.limit)
    {
        return Err(invalid());
    }
    execute(window, app, "messages_around", json!(params)).await
}
/// Pide al teléfono (o al canal) 50 mensajes anteriores a los más antiguos guardados.
#[tauri::command]
pub async fn wa_messages_older(
    window: Webview,
    app: AppHandle,
    chat_jid: String,
) -> AppResult<Value> {
    if !valid_chat_jid(&chat_jid) {
        return Err(invalid());
    }
    execute(window, app, "messages_older", json!({"chat_jid":chat_jid})).await
}
/// Obtiene una vista previa sin bloquear el envío; requiere la sesión desbloqueada.
#[tauri::command]
pub async fn wa_link_preview(
    window: Webview,
    app: AppHandle,
    url: String,
    request_id: Option<String>,
) -> AppResult<Value> {
    if url.is_empty() || url.len() > 2048 || !valid_preview_token(request_id.as_deref()) {
        return Err(invalid());
    }
    let mut args = json!({ "url": url });
    if let Some(id) = request_id {
        args["request_id"] = json!(id);
    }
    execute(window, app, "link_preview", args).await
}

#[tauri::command]
pub async fn wa_send_text(
    window: Webview,
    app: AppHandle,
    params: SendTextRequest,
) -> AppResult<Value> {
    if !params.valid() {
        return Err(invalid());
    };
    execute(window, app, "send_text", json!(params)).await
}
#[tauri::command]
pub async fn wa_react(window: Webview, app: AppHandle, params: ReactionParams) -> AppResult<Value> {
    if !params.valid() {
        return Err(invalid());
    };
    execute(window, app, "react", json!(params)).await
}
#[tauri::command]
pub async fn wa_mark_read(
    window: Webview,
    app: AppHandle,
    chat_jid: String,
    read_receipts: Option<bool>,
) -> AppResult<Value> {
    if !valid_chat_jid(&chat_jid) {
        return Err(invalid());
    };
    let args = with_receipts(json!({"chat_jid":chat_jid}), read_receipts);
    execute(window, app, "mark_read", args).await
}
#[tauri::command]
pub async fn wa_subscribe_presence(
    window: Webview,
    app: AppHandle,
    chat_jid: String,
) -> AppResult<Value> {
    if !valid_writable_chat_jid(&chat_jid) {
        return Err(invalid());
    };
    execute(
        window,
        app,
        "subscribe_presence",
        json!({"chat_jid":chat_jid}),
    )
    .await
}
/// Publica la disponibilidad propia; apagarla se permite con la app bloqueada.
#[tauri::command]
pub async fn wa_set_presence(window: Webview, app: AppHandle, available: bool) -> AppResult<Value> {
    crate::commands::lock::authorize(&window)?;
    if available && app.state::<LockService>().status()?.locked {
        return Err(AppError::LockError);
    }
    request(app, "set_presence", json!({"available":available})).await
}
#[tauri::command]
pub async fn wa_set_typing(
    window: Webview,
    app: AppHandle,
    chat_jid: String,
    typing: bool,
) -> AppResult<Value> {
    if !valid_writable_chat_jid(&chat_jid) {
        return Err(invalid());
    };
    execute(
        window,
        app,
        "set_typing",
        json!({"chat_jid":chat_jid,"typing":typing}),
    )
    .await
}
fn valid_url(value: &str) -> bool {
    value.len() <= 8192
        && tauri::Url::parse(value).is_ok_and(|u| {
            matches!(u.scheme(), "http" | "https")
                && u.host_str().is_some()
                && u.username().is_empty()
                && u.password().is_none()
        })
}
#[tauri::command]
pub async fn wa_open_link(window: Webview, app: AppHandle, url: String) -> AppResult<()> {
    authorize(&window, &app)?;
    if !valid_url(&url) {
        return Err(invalid());
    };
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|_| AppError::Internal("No se pudo abrir el enlace".into()))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn validates() {
        let p = MessagesListParams {
            chat_jid: "123@lid".into(),
            limit: 100,
            before: None,
        };
        assert!(p.valid());
        let p = SendTextParams {
            chat_jid: "123@lid".into(),
            text: "á".repeat(65536),
            reply_to: None,
            client_id: "550e8400-e29b-41d4-a716-446655440000".into(),
        };
        assert!(p.valid());
        let p = SendTextParams {
            text: "a".repeat(65537),
            ..p
        };
        assert!(!p.valid());
        let mut p = SendTextParams {
            chat_jid: "123@lid".into(),
            text: "x".into(),
            reply_to: None,
            client_id: "bad".into(),
        };
        assert!(!p.valid());
        p.client_id = "550e8400-e29b-41d4-a716-446655440000".into();
        p.chat_jid = "bad@lid".into();
        assert!(!p.valid());
        let p = ReactionParams {
            chat_jid: "123@lid".into(),
            message_id: "a".into(),
            emoji: "a".repeat(9),
        };
        assert!(!p.valid());
        let p = MessagesListParams {
            chat_jid: "123@lid".into(),
            limit: 101,
            before: None,
        };
        assert!(!p.valid());
        for url in [
            "javascript:alert(1)",
            "file:///tmp/a",
            "https://user@example.com",
        ] {
            assert!(!valid_url(url))
        }
        assert!(valid_url("https://example.com/"));
    }
    #[test]
    fn allows_reads_but_rejects_writes_for_channels_and_broadcasts() {
        for jid in ["123@newsletter", "123@broadcast"] {
            let p = MessagesListParams {
                chat_jid: jid.into(),
                limit: 50,
                before: None,
            };
            assert!(p.valid());
            let p = SendTextParams {
                chat_jid: jid.into(),
                text: "x".into(),
                reply_to: None,
                client_id: "550e8400-e29b-41d4-a716-446655440000".into(),
            };
            assert!(!p.valid());
            let p = ReactionParams {
                chat_jid: jid.into(),
                message_id: "a".into(),
                emoji: "👍".into(),
            };
            assert!(!p.valid());
            assert!(valid_chat_jid(jid));
            assert!(!valid_writable_chat_jid(jid));
        }
    }
}

#[cfg(test)]
mod mention_tests {
    use super::*;

    fn valid_client() -> String {
        "550e8400-e29b-41d4-a716-446655440000".into()
    }

    fn request(chat: &str, mentions: Vec<&str>) -> SendTextRequest {
        SendTextRequest {
            chat_jid: chat.into(),
            text: "hola @34611000001".into(),
            reply_to: None,
            client_id: valid_client(),
            mentions: mentions.into_iter().map(str::to_owned).collect(),
            link_preview_token: None,
        }
    }

    #[test]
    fn send_text_accepts_optional_mentions_only_in_groups() {
        for jid in ["34611000001@s.whatsapp.net", "900000000000001@lid"] {
            assert!(request("120363000000000001@g.us", vec![jid]).valid());
        }
        assert!(request(
            "120363000000000001@g.us",
            vec!["34611000001@s.whatsapp.net", "900000000000001@lid"]
        )
        .valid());
        assert!(request("34611000001@s.whatsapp.net", vec![]).valid());
        assert!(!request(
            "34611000001@s.whatsapp.net",
            vec!["34611000001@s.whatsapp.net"]
        )
        .valid());
        assert!(!request("900000000000001@lid", vec!["900000000000001@lid"]).valid());
        assert!(!request("123@newsletter", vec!["34611000001@s.whatsapp.net"]).valid());
    }

    #[test]
    fn send_text_rejects_malformed_or_excessive_mentions() {
        let group = "120363000000000001@g.us";
        for jid in [
            "34611000001@g.us",
            "34611000001@newsletter",
            "34611000001",
            "abc@s.whatsapp.net",
            "1234@s.whatsapp.net",
            "123456789012345678901@s.whatsapp.net",
            "34611000001:1@s.whatsapp.net",
            "34611000001@s.whatsapp.net.evil",
            "",
        ] {
            assert!(!request(group, vec![jid]).valid(), "{jid}");
        }
        let fifty: Vec<String> = (0..50)
            .map(|i| format!("3461100{:04}@s.whatsapp.net", i))
            .collect();
        let mut params = request(group, vec![]);
        params.mentions = fifty;
        assert!(params.valid());
        params.mentions.push("34611000001@s.whatsapp.net".into());
        assert!(!params.valid());
    }

    #[test]
    fn send_text_omits_empty_mentions_in_the_wire_payload() {
        let params = request("34611000001@s.whatsapp.net", vec![]);
        let value = serde_json::to_value(&params).unwrap();
        assert!(value.get("mentions").is_none());
        assert!(serde_json::to_value(&params)
            .unwrap()
            .get("chat_jid")
            .is_some());
        let params = request("120363000000000001@g.us", vec!["900000000000001@lid"]);
        assert_eq!(
            serde_json::to_value(&params).unwrap()["mentions"],
            serde_json::json!(["900000000000001@lid"])
        );
    }
}
