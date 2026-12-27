//! Consultas de solo lectura sobre personas, solo desde el shell desbloqueado.
use crate::{
    commands::wa::{authorize, request},
    services::wa_protocol::{valid_chat_jid, valid_writable_chat_jid},
    utils::error::{AppError, AppResult},
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Webview};

const MAX_NAME_CHARS: usize = 200;
const MAX_DESCRIPTION_CHARS: usize = 2048;
const MAX_ABOUT_CHARS: usize = 512;
const MAX_PARTICIPANTS: usize = 2048;
const MAX_COMMON_GROUPS: usize = 100;
const MAX_MENTIONS: usize = 50;

/// Parámetros de `wa_messages_by_sender`.
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MessagesBySenderParams {
    chat_jid: String,
    sender: String,
    limit: u16,
    before: Option<String>,
}

fn invalid() -> AppError {
    AppError::InvalidInput("Parámetros inválidos".into())
}

/// Un identificador de persona: teléfono o LID, nunca un grupo.
fn valid_person_jid(jid: &str) -> bool {
    valid_writable_chat_jid(jid) && !jid.ends_with("@g.us")
}

fn valid_mention_id(id: &str) -> bool {
    (5..=20).contains(&id.len()) && id.bytes().all(|c| c.is_ascii_digit())
}

impl MessagesBySenderParams {
    fn valid(&self) -> bool {
        valid_chat_jid(&self.chat_jid)
            && valid_person_jid(&self.sender)
            && (1..=100).contains(&self.limit)
            && self.before.as_ref().is_none_or(|v| v.len() <= 2048)
    }
}

fn clip(text: &mut String, max: usize) {
    if let Some((end, _)) = text.char_indices().nth(max) {
        text.truncate(end);
    }
}

/// Acota nombres, descripción y listas antes de que lleguen a la interfaz.
pub(crate) fn bound_people(value: &mut Value) {
    match value {
        Value::Object(map) => {
            for (key, child) in map.iter_mut() {
                match child {
                    Value::String(text) => match key.as_str() {
                        "name" => clip(text, MAX_NAME_CHARS),
                        "description" => clip(text, MAX_DESCRIPTION_CHARS),
                        "about" => clip(text, MAX_ABOUT_CHARS),
                        _ => {}
                    },
                    Value::Array(list) => {
                        match key.as_str() {
                            "participants" => list.truncate(MAX_PARTICIPANTS),
                            "common_groups" => list.truncate(MAX_COMMON_GROUPS),
                            "people" => list.truncate(MAX_MENTIONS),
                            _ => {}
                        }
                        list.iter_mut().for_each(bound_people);
                    }
                    other => bound_people(other),
                }
            }
        }
        Value::Array(list) => list.iter_mut().for_each(bound_people),
        _ => {}
    }
}

async fn execute(
    window: Webview,
    app: AppHandle,
    cmd: &'static str,
    args: Value,
) -> AppResult<Value> {
    authorize(&window, &app)?;
    let mut out = request(app.clone(), cmd, args).await?;
    authorize(&window, &app)?;
    bound_people(&mut out);
    Ok(out)
}

/// Ficha de una persona: nombre, teléfono real, «Info» visible y grupos en común.
#[tauri::command]
pub async fn wa_person_info(
    window: Webview,
    app: AppHandle,
    jid: String,
    local_only: Option<bool>,
) -> AppResult<Value> {
    if !valid_person_jid(&jid) {
        return Err(invalid());
    }
    let mut args = json!({"jid":jid});
    if let Some(local_only) = local_only {
        args["local_only"] = json!(local_only);
    }
    execute(window, app, "person_info", args).await
}

/// Mensajes locales de una persona dentro de un chat, del más reciente al más antiguo.
#[tauri::command]
pub async fn wa_messages_by_sender(
    window: Webview,
    app: AppHandle,
    params: MessagesBySenderParams,
) -> AppResult<Value> {
    if !params.valid() {
        return Err(invalid());
    }
    execute(window, app, "messages_by_sender", json!(params)).await
}

/// Nombres de las personas mencionadas con `@número`; no toca el texto guardado.
#[tauri::command]
pub async fn wa_resolve_mentions(
    window: Webview,
    app: AppHandle,
    ids: Vec<String>,
) -> AppResult<Value> {
    if ids.is_empty() || ids.len() > MAX_MENTIONS || !ids.iter().all(|id| valid_mention_id(id)) {
        return Err(invalid());
    }
    execute(window, app, "resolve_mentions", json!({"ids":ids})).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_people_but_not_groups_or_junk() {
        assert!(valid_person_jid("34611000001@s.whatsapp.net"));
        assert!(valid_person_jid("9000@lid"));
        for jid in ["123@g.us", "123@newsletter", "x@lid", ""] {
            assert!(!valid_person_jid(jid));
        }
        assert!(valid_mention_id("34611000001"));
        for id in ["1234", "123456789012345678901", "12a45", ""] {
            assert!(!valid_mention_id(id));
        }
    }

    #[test]
    fn bounds_the_page_of_a_sender() {
        let params = MessagesBySenderParams {
            chat_jid: "123@g.us".into(),
            sender: "9000@lid".into(),
            limit: 100,
            before: None,
        };
        assert!(params.valid());
        let params = MessagesBySenderParams {
            limit: 101,
            ..params
        };
        assert!(!params.valid());
    }

    #[test]
    fn clips_names_description_and_member_count() {
        let mut value = json!({
            "name": "á".repeat(400),
            "group": {
                "description": "d".repeat(5000),
                "participants": vec![json!({"name":"n".repeat(300)}); MAX_PARTICIPANTS + 5],
            }
        });
        bound_people(&mut value);
        assert_eq!(value["name"].as_str().unwrap().chars().count(), 200);
        assert_eq!(value["group"]["description"].as_str().unwrap().len(), 2048);
        let list = value["group"]["participants"].as_array().unwrap();
        assert_eq!(list.len(), MAX_PARTICIPANTS);
        assert_eq!(list[0]["name"].as_str().unwrap().len(), 200);
    }
}
