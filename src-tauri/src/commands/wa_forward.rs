//! Reenvío a varios chats: cada destino se valida aquí y se envía por separado.
use super::wa::{authorize, request};
use crate::{
    services::wa_protocol::{valid_chat_jid, valid_writable_chat_jid},
    utils::error::{AppError, AppResult},
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::HashSet,
    sync::{Mutex, PoisonError},
};
use tauri::{AppHandle, Webview};

const MAX_TARGETS: usize = 5;
/// Envíos (mensajes × chats) que admite una confirmación.
const MAX_SENDS: usize = 30;
/// Lotes recientes que se recuerdan.
const MAX_BATCHES: usize = 16;

/// Pares (mensaje, destino) ya reservados por cada lote reciente.
type Ledger = Vec<(String, HashSet<(String, String)>)>;
static LEDGER: Mutex<Ledger> = Mutex::new(Vec::new());

/// Reserva los envíos sin pasar del total confirmado ni de los destinos que
/// admite el mensaje, aunque la interfaz los pida de uno en uno.
fn reserve(
    ledger: &mut Ledger,
    batch: &str,
    message: &str,
    chats: &[&str],
    total: usize,
    limit: usize,
) -> bool {
    let index = match ledger.iter().position(|(id, _)| id == batch) {
        Some(index) => index,
        None => {
            if ledger.len() >= MAX_BATCHES {
                ledger.remove(0);
            }
            ledger.push((batch.to_owned(), HashSet::new()));
            ledger.len() - 1
        }
    };
    let sent = &mut ledger[index].1;
    let mut next = sent.clone();
    next.extend(
        chats
            .iter()
            .map(|chat| (message.to_owned(), (*chat).to_owned())),
    );
    let targets = next.iter().filter(|(id, _)| id == message).count();
    if next.len() > total.min(MAX_SENDS) || targets > limit {
        return false;
    }
    *sent = next;
    true
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ForwardTarget {
    chat_jid: String,
    client_id: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ForwardParams {
    chat_jid: String,
    message_id: String,
    targets: Vec<ForwardTarget>,
    /// Una confirmación del usuario: agrupa todos sus envíos.
    batch_id: String,
    /// Mensajes × chats confirmados.
    total: usize,
}

impl ForwardParams {
    fn valid(&self) -> bool {
        let targets = &self.targets;
        valid_chat_jid(&self.chat_jid)
            && !self.message_id.is_empty()
            && self.message_id.len() <= 256
            && (1..=MAX_TARGETS).contains(&targets.len())
            && (targets.len()..=MAX_SENDS).contains(&self.total)
            && uuid::Uuid::parse_str(&self.batch_id).is_ok_and(|v| v.to_string() == self.batch_id)
            && targets.iter().enumerate().all(|(index, target)| {
                valid_writable_chat_jid(&target.chat_jid)
                    && uuid::Uuid::parse_str(&target.client_id)
                        .is_ok_and(|v| v.to_string() == target.client_id)
                    && targets[..index]
                        .iter()
                        .all(|seen| seen.chat_jid != target.chat_jid)
            })
    }
}

/// Sin una respuesta clara del sidecar se aplica el límite estricto.
fn within_limit(max: Option<u64>, targets: usize) -> bool {
    targets as u64 <= max.unwrap_or(1).min(MAX_TARGETS as u64)
}

/// Reenvía un mensaje a 1–5 chats. El fallo de un destino no detiene a los demás.
#[tauri::command]
pub async fn wa_forward(
    window: Webview,
    app: AppHandle,
    params: ForwardParams,
) -> AppResult<Value> {
    if !params.valid() {
        return Err(AppError::InvalidInput("Parámetros inválidos".into()));
    }
    authorize(&window, &app)?;
    let source = json!({"chat_jid": params.chat_jid, "message_id": params.message_id});
    let limit = request(app.clone(), "forward_limit", source).await?;
    let max = limit["max"].as_u64();
    let chats: Vec<&str> = params.targets.iter().map(|t| t.chat_jid.as_str()).collect();
    let allowed = within_limit(max, chats.len())
        && reserve(
            &mut LEDGER.lock().unwrap_or_else(PoisonError::into_inner),
            &params.batch_id,
            &params.message_id,
            &chats,
            params.total,
            max.unwrap_or(1).min(MAX_TARGETS as u64) as usize,
        );
    if !allowed {
        return Err(AppError::InvalidInput(
            "Supera el límite de reenvío: 30 envíos por confirmación y un solo chat para lo reenviado muchas veces".into(),
        ));
    }
    let mut results = Vec::with_capacity(params.targets.len());
    for target in &params.targets {
        // La app puede haberse bloqueado entre un destino y otro.
        authorize(&window, &app)?;
        let args = json!({
            "chat_jid": params.chat_jid,
            "message_id": params.message_id,
            "to_jid": target.chat_jid,
            "client_id": target.client_id,
            "batch_id": params.batch_id,
        });
        let ok = request(app.clone(), "forward_message", args).await.is_ok();
        results.push(json!({"chat_jid": target.chat_jid, "ok": ok}));
    }
    Ok(json!({ "results": results }))
}

/// Grupos donde no se puede escribir, para no ofrecerlos como destino.
#[tauri::command]
pub async fn wa_forward_blocked(window: Webview, app: AppHandle) -> AppResult<Value> {
    authorize(&window, &app)?;
    request(app, "forward_blocked", json!({})).await
}

/// «Responder en privado»: texto al autor citando su mensaje del grupo.
#[derive(serde::Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct PrivateReplyParams {
    chat_jid: String,
    text: String,
    reply_to: String,
    reply_chat_jid: String,
    client_id: String,
    #[serde(
        default,
        deserialize_with = "super::wa_link_preview::deserialize_optional_token",
        skip_serializing_if = "Option::is_none"
    )]
    link_preview_token: Option<String>,
}

#[cfg(test)]
type PrivateReplyWithPreview = PrivateReplyParams;

impl PrivateReplyParams {
    /// Un grupo citado desde el chat de una persona, nunca al revés.
    fn valid(&self) -> bool {
        valid_writable_chat_jid(&self.chat_jid)
            && !self.chat_jid.ends_with("@g.us")
            && valid_writable_chat_jid(&self.reply_chat_jid)
            && self.reply_chat_jid.ends_with("@g.us")
            && !self.reply_to.is_empty()
            && self.reply_to.len() <= 256
            && (1..=65536).contains(&self.text.chars().count())
            && uuid::Uuid::parse_str(&self.client_id).is_ok_and(|v| v.to_string() == self.client_id)
            && super::wa_conversation::valid_preview_token(self.link_preview_token.as_deref())
    }
}

#[tauri::command]
pub async fn wa_send_private_reply(
    window: Webview,
    app: AppHandle,
    params: PrivateReplyParams,
) -> AppResult<Value> {
    if !params.valid() {
        return Err(AppError::InvalidInput("Parámetros inválidos".into()));
    }
    authorize(&window, &app)?;
    request(app, "send_text", json!(params)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn params(chats: &[&str]) -> ForwardParams {
        ForwardParams {
            chat_jid: "111@s.whatsapp.net".into(),
            message_id: "A".into(),
            targets: chats
                .iter()
                .map(|chat| ForwardTarget {
                    chat_jid: (*chat).into(),
                    client_id: "a4d278af-4338-4c13-9861-8902f7d0f40e".into(),
                })
                .collect(),
            batch_id: "a4d278af-4338-4c13-9861-8902f7d0f40e".into(),
            total: chats.len().max(1),
        }
    }

    #[test]
    fn one_confirmation_never_exceeds_thirty_sends() {
        let mut ledger = Ledger::new();
        for n in 0..MAX_SENDS {
            let message = format!("m{n}");
            assert!(reserve(&mut ledger, "a", &message, &["1"], 100, 5));
        }
        assert!(!reserve(&mut ledger, "a", "extra", &["1"], 100, 5));
        assert!(reserve(&mut ledger, "b", "x", &["1"], 1, 5));
        assert!(
            !reserve(&mut ledger, "b", "y", &["1"], 1, 5),
            "total confirmado"
        );
        assert!(reserve(&mut ledger, "c", "often", &["1"], 30, 1));
        assert!(!reserve(&mut ledger, "c", "often", &["2"], 30, 1));
    }

    #[test]
    fn limits_and_validates_destinations() {
        let people: Vec<String> = (1..=6).map(|n| format!("{n}@s.whatsapp.net")).collect();
        let people: Vec<&str> = people.iter().map(String::as_str).collect();
        assert!(params(&people[..5]).valid());
        assert!(!params(&people).valid());
        assert!(!params(&[]).valid());
        assert!(!params(&["1@s.whatsapp.net", "1@s.whatsapp.net"]).valid());
        for chat in ["1@newsletter", "status@broadcast", "1@broadcast", "x"] {
            assert!(!params(&[chat]).valid(), "{chat}");
        }
        assert!(params(&["120363000000000001@g.us"]).valid());
    }

    #[test]
    fn frequently_forwarded_goes_to_one_chat() {
        assert!(within_limit(Some(1), 1));
        assert!(!within_limit(Some(1), 2));
        assert!(within_limit(Some(5), 5));
        assert!(!within_limit(Some(50), 6));
        assert!(!within_limit(None, 2));
    }

    #[test]
    fn private_reply_goes_from_a_group_to_a_person() {
        let reply = |chat: &str, group: &str| PrivateReplyParams {
            chat_jid: chat.into(),
            text: "a".into(),
            reply_to: "A".into(),
            reply_chat_jid: group.into(),
            client_id: "a4d278af-4338-4c13-9861-8902f7d0f40e".into(),
            link_preview_token: None,
        };
        let group = "120363000000000001@g.us";
        assert!(reply("1@s.whatsapp.net", group).valid());
        assert!(!reply(group, group).valid());
        assert!(!reply("1@s.whatsapp.net", "2@s.whatsapp.net").valid());
    }
}

#[cfg(test)]
mod link_preview_token_tests {
    use super::*;
    #[test]
    fn private_reply_token_valid_invalid_and_absent() {
        let base = serde_json::json!({"chat_jid":"123456789@s.whatsapp.net","text":"hola", "reply_to":"ABC", "reply_chat_jid":"120363000000000001@g.us", "client_id":"a4d278af-4338-4c13-9861-8902f7d0f40e"});
        for (token, expected) in [
            (None, true),
            (Some("0f8b6a52-2a43-4c7e-9d3b-5b2f7c1e8a90"), true),
            (Some("invalido"), false),
        ] {
            let mut value = base.clone();
            if let Some(token) = token {
                value["link_preview_token"] = token.into();
            }
            let params: PrivateReplyWithPreview = serde_json::from_value(value).unwrap();
            assert_eq!(params.valid(), expected);
        }
    }
}
