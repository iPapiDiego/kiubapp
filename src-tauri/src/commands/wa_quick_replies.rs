//! Frases rápidas privadas de la cuenta: solo se leen y escriben desbloqueada.
use super::wa::{authorize, request};
use crate::utils::error::{AppError, AppResult};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashSet;
use tauri::{AppHandle, Webview};

/// Máximo de frases guardadas por cuenta.
pub const MAX_QUICK_REPLIES: usize = 200;
/// Longitud máxima del atajo, sin la barra inicial.
pub const MAX_QUICK_REPLY_SHORTCUT: usize = 32;
/// Máximo de caracteres del texto de una frase.
pub const MAX_QUICK_REPLY_TEXT: usize = 4000;
/// Mismo tope que Go: la lista codificada en JSON no supera 700 KiB.
pub const MAX_QUICK_REPLY_JSON_BYTES: usize = 700 * 1024;
/// Texto visible cuando ya no cabe ninguna frase más.
pub const QUICK_REPLY_FULL_MESSAGE: &str =
    "No queda espacio para más frases. Borra o acorta alguna.";

/// Frase rápida tal como viaja entre sidecar y frontend.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct QuickReply {
    pub id: String,
    pub shortcut: String,
    pub text: String,
}

/// Datos para crear (sin id) o editar una frase rápida.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct QuickReplySaveParams {
    #[serde(default)]
    pub id: Option<String>,
    pub shortcut: String,
    pub text: String,
}

/// Orden completo que se aplica a las frases guardadas.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct QuickReplyOrderParams {
    pub ids: Vec<String>,
}

#[derive(Deserialize)]
struct QuickReplyList {
    items: Vec<QuickReply>,
}

#[derive(Deserialize)]
struct QuickReplySaved {
    item: QuickReply,
}

fn invalid() -> AppError {
    AppError::InvalidInput("Frase rápida inválida".into())
}

fn full() -> AppError {
    AppError::InvalidInput(QUICK_REPLY_FULL_MESSAGE.into())
}

/// Longitud que ocupa `value` como cadena JSON igual que encoding/json de Go.
fn go_json_string_len(value: &str) -> usize {
    let mut len = 2;
    for ch in value.chars() {
        len += match ch {
            '"' | '\\' | '\n' | '\r' | '\t' | '\u{08}' | '\u{0c}' => 2,
            '<' | '>' | '&' | '\u{2028}' | '\u{2029}' => 6,
            c if (c as u32) < 0x20 => 6,
            c => c.len_utf8(),
        };
    }
    len
}

/// Bytes del JSON `{"items":[...]}` tal como lo serializa el sidecar.
fn encoded_list_len(items: &[QuickReply]) -> usize {
    let mut total = 12;
    for (index, item) in items.iter().enumerate() {
        if index > 0 {
            total += 1;
        }
        total += 27
            + go_json_string_len(&item.id)
            + go_json_string_len(&item.shortcut)
            + go_json_string_len(&item.text);
    }
    total
}

/// Comprueba el tope de 700 KiB antes de pedir al sidecar que guarde.
fn save_fits_budget(items: &[QuickReply], params: &QuickReplySaveParams) -> bool {
    let mut projected = items.to_vec();
    if let Some(id) = params.id.as_deref() {
        let Some(item) = projected.iter_mut().find(|item| item.id == id) else {
            return true;
        };
        item.shortcut = params.shortcut.clone();
        item.text = params.text.clone();
    } else {
        projected.push(QuickReply {
            id: "0".repeat(32),
            shortcut: params.shortcut.clone(),
            text: params.text.clone(),
        });
    }
    encoded_list_len(&projected) <= MAX_QUICK_REPLY_JSON_BYTES
}

fn valid_id(id: &str) -> bool {
    id.len() == 32 && id.bytes().all(|c| matches!(c, b'0'..=b'9' | b'a'..=b'f'))
}

fn valid_shortcut(shortcut: &str) -> bool {
    let mut count = 0;
    for ch in shortcut.chars() {
        count += 1;
        if count > MAX_QUICK_REPLY_SHORTCUT {
            return false;
        }
        if !(ch.is_alphanumeric() || ch == '-' || ch == '_') {
            return false;
        }
    }
    count > 0
}

fn valid_text(text: &str) -> bool {
    let mut count = 0;
    let mut visible = false;
    for ch in text.chars() {
        count += 1;
        if count > MAX_QUICK_REPLY_TEXT {
            return false;
        }
        if !ch.is_whitespace() {
            visible = true;
        }
    }
    visible
}

fn valid_reply(reply: &QuickReply) -> bool {
    valid_id(&reply.id) && valid_shortcut(&reply.shortcut) && valid_text(&reply.text)
}

fn save_args(params: &QuickReplySaveParams) -> AppResult<Value> {
    if !valid_shortcut(&params.shortcut) || !valid_text(&params.text) {
        return Err(invalid());
    }
    let mut args = json!({"shortcut": params.shortcut, "text": params.text});
    if let Some(id) = params.id.as_deref() {
        if !valid_id(id) {
            return Err(invalid());
        }
        args["id"] = json!(id);
    }
    Ok(args)
}

fn order_args(ids: &[String]) -> AppResult<Value> {
    if ids.len() > MAX_QUICK_REPLIES {
        return Err(invalid());
    }
    let mut seen = HashSet::with_capacity(ids.len());
    for id in ids {
        if !valid_id(id) || !seen.insert(id.as_str()) {
            return Err(invalid());
        }
    }
    Ok(json!({"ids": ids}))
}

fn parse_list(data: Value) -> AppResult<Vec<QuickReply>> {
    let list: QuickReplyList = serde_json::from_value(data).map_err(|_| invalid())?;
    if list.items.len() > MAX_QUICK_REPLIES {
        return Err(invalid());
    }
    let mut ids = HashSet::with_capacity(list.items.len());
    for item in &list.items {
        if !valid_reply(item) || !ids.insert(item.id.as_str()) {
            return Err(invalid());
        }
    }
    Ok(list.items)
}

fn parse_saved(data: Value, expected_id: Option<&str>) -> AppResult<QuickReply> {
    let saved: QuickReplySaved = serde_json::from_value(data).map_err(|_| invalid())?;
    if !valid_reply(&saved.item) || expected_id.is_some_and(|id| id != saved.item.id) {
        return Err(invalid());
    }
    Ok(saved.item)
}

/// Lista las frases rápidas en su orden guardado.
#[tauri::command]
pub async fn wa_quick_replies_list(window: Webview, app: AppHandle) -> AppResult<Vec<QuickReply>> {
    authorize(&window, &app)?;
    let data = request(app.clone(), "quick_replies_list", json!({})).await?;
    authorize(&window, &app)?;
    parse_list(data)
}

/// Crea una frase nueva o actualiza una existente.
#[tauri::command]
pub async fn wa_quick_reply_save(
    window: Webview,
    app: AppHandle,
    params: QuickReplySaveParams,
) -> AppResult<QuickReply> {
    let args = save_args(&params)?;
    let expected = params.id.clone();
    authorize(&window, &app)?;
    let listed = request(app.clone(), "quick_replies_list", json!({})).await?;
    authorize(&window, &app)?;
    let items = parse_list(listed)?;
    if !save_fits_budget(&items, &params) {
        return Err(full());
    }
    let data = request(app.clone(), "quick_reply_save", args).await?;
    authorize(&window, &app)?;
    parse_saved(data, expected.as_deref())
}

/// Borra una frase rápida por identificador.
#[tauri::command]
pub async fn wa_quick_reply_delete(window: Webview, app: AppHandle, id: String) -> AppResult<()> {
    if !valid_id(&id) {
        return Err(invalid());
    }
    authorize(&window, &app)?;
    request(app.clone(), "quick_reply_delete", json!({"id": id})).await?;
    authorize(&window, &app)?;
    Ok(())
}

/// Aplica el orden completo elegido en Ajustes.
#[tauri::command]
pub async fn wa_quick_reply_order(
    window: Webview,
    app: AppHandle,
    ids: Vec<String>,
) -> AppResult<()> {
    let args = order_args(&ids)?;
    authorize(&window, &app)?;
    request(app.clone(), "quick_reply_order", args).await?;
    authorize(&window, &app)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn reply(id: &str, shortcut: &str, text: &str) -> QuickReply {
        QuickReply {
            id: id.into(),
            shortcut: shortcut.into(),
            text: text.into(),
        }
    }

    #[test]
    fn validates_shortcut_and_text_limits() {
        assert!(valid_shortcut("precio"));
        assert!(valid_shortcut("Promo_2-ñ"));
        assert!(valid_shortcut(&"a".repeat(MAX_QUICK_REPLY_SHORTCUT)));
        let bad_shortcuts = [
            "".to_string(),
            "a".repeat(MAX_QUICK_REPLY_SHORTCUT + 1),
            "con espacio".into(),
            "/precio".into(),
            "a.b".into(),
        ];
        for bad in &bad_shortcuts {
            assert!(!valid_shortcut(bad), "{bad:?}");
        }
        assert!(valid_text("Hola"));
        assert!(valid_text("Línea 1\nLínea 2"));
        assert!(valid_text(&"é".repeat(MAX_QUICK_REPLY_TEXT)));
        let bad_texts = [
            "".to_string(),
            "  \n\t ".into(),
            "é".repeat(MAX_QUICK_REPLY_TEXT + 1),
        ];
        for bad in &bad_texts {
            assert!(!valid_text(bad), "{bad:?}");
        }
    }

    #[test]
    fn validates_ids_and_save_arguments() {
        let id = "0123456789abcdef0123456789abcdef";
        assert!(valid_id(id));
        let invalid_ids = [
            "".to_string(),
            "corto".into(),
            "A".repeat(32),
            "g".repeat(32),
            "a".repeat(33),
        ];
        for bad in &invalid_ids {
            assert!(!valid_id(bad), "{bad}");
        }
        let created = save_args(&QuickReplySaveParams {
            id: None,
            shortcut: "precio".into(),
            text: "Hola".into(),
        })
        .unwrap();
        assert!(created.get("id").is_none());
        assert_eq!(created["shortcut"], "precio");
        let edited = save_args(&QuickReplySaveParams {
            id: Some(id.into()),
            shortcut: "precio".into(),
            text: "Hola".into(),
        })
        .unwrap();
        assert_eq!(edited["id"], id);
        for params in [
            QuickReplySaveParams {
                id: Some("malo".into()),
                shortcut: "precio".into(),
                text: "Hola".into(),
            },
            QuickReplySaveParams {
                id: None,
                shortcut: "/precio".into(),
                text: "Hola".into(),
            },
            QuickReplySaveParams {
                id: None,
                shortcut: "precio".into(),
                text: " ".into(),
            },
        ] {
            assert!(save_args(&params).is_err());
        }
    }

    #[test]
    fn validates_order_shape_and_response() {
        let id = "0123456789abcdef0123456789abcdef";
        let other = "fedcba9876543210fedcba9876543210";
        assert!(order_args(&[]).is_ok());
        assert!(order_args(&[id.into(), other.into()]).is_ok());
        assert!(order_args(&[id.into(), id.into()]).is_err());
        assert!(order_args(&["malo".into()]).is_err());
        let too_many: Vec<String> = (0..=MAX_QUICK_REPLIES)
            .map(|i| format!("{i:032x}"))
            .collect();
        assert!(order_args(&too_many).is_err());

        let list = parse_list(json!({"items": [reply(id, "precio", "Hola")]})).unwrap();
        assert_eq!(list.len(), 1);
        assert!(parse_list(json!({"items": [reply("malo", "precio", "Hola")]})).is_err());
        assert!(parse_list(
            json!({"items": [reply(id, "precio", "Hola"), reply(id, "otra", "Hola")]})
        )
        .is_err());
        assert!(parse_list(json!({"items": []})).is_ok());
        let saved = parse_saved(json!({"item": reply(id, "precio", "Hola")}), Some(id)).unwrap();
        assert_eq!(saved.id, id);
        assert!(parse_saved(json!({"item": reply(id, "precio", "Hola")}), Some(other)).is_err());
        assert!(parse_saved(json!({"item": reply(id, "precio", " ") }), None).is_err());
    }

    #[test]
    fn validation_errors_never_repeat_private_text() {
        let secret = "SECRETO-BANCARIO-123";
        let error = save_args(&QuickReplySaveParams {
            id: None,
            shortcut: secret.into(),
            text: " ".into(),
        })
        .unwrap_err();
        assert!(!format!("{error:?}").contains(secret));
        assert_eq!(error.to_string(), "Entrada inválida: Frase rápida inválida");
        let full_error = full();
        assert!(full_error.to_string().contains(QUICK_REPLY_FULL_MESSAGE));
        assert!(!format!("{full_error:?}").contains(secret));
    }

    #[test]
    fn json_size_matches_go_escaping_and_list_envelope() {
        assert_eq!(go_json_string_len(""), 2);
        assert_eq!(go_json_string_len("Hola"), 6);
        assert_eq!(go_json_string_len("\"\\\n"), 8);
        assert_eq!(go_json_string_len("<>&"), 2 + 6 + 6 + 6);
        assert_eq!(go_json_string_len("\u{1}"), 8);
        assert_eq!(go_json_string_len("\u{2028}"), 8);
        assert_eq!(go_json_string_len("😀"), 6);
        let id = "0123456789abcdef0123456789abcdef";
        let item = reply(id, "precio", "Hola");
        assert_eq!(encoded_list_len(&[]), 12);
        assert_eq!(encoded_list_len(&[item]), 87);
    }

    #[test]
    fn worst_case_budget_is_always_listable_through_protocol_line() {
        let worst = "\u{1}😀".repeat(2000);
        assert!(valid_text(&worst));
        let mut items: Vec<QuickReply> = Vec::new();
        for index in 0..MAX_QUICK_REPLIES {
            let params = QuickReplySaveParams {
                id: None,
                shortcut: format!("llena{index}"),
                text: worst.clone(),
            };
            if !save_fits_budget(&items, &params) {
                break;
            }
            items.push(reply(
                &format!("{index:032x}"),
                &params.shortcut,
                &params.text,
            ));
        }
        assert!(!items.is_empty() && items.len() < MAX_QUICK_REPLIES);
        assert!(encoded_list_len(&items) <= MAX_QUICK_REPLY_JSON_BYTES);
        let rejected = QuickReplySaveParams {
            id: None,
            shortcut: "sobra".into(),
            text: worst.clone(),
        };
        assert!(!save_fits_budget(&items, &rejected));

        let payload = json!({"items": items});
        let line = serde_json::to_string(&json!({"v": 1, "id": "1", "ok": true, "data": payload}))
            .unwrap();
        assert!(
            line.len() < crate::services::wa_protocol::MAX_LINE,
            "line={}",
            line.len()
        );
        assert!(parse_list(payload).is_ok());

        let short_id = "0".repeat(32);
        let mut with_short = vec![reply(&short_id, "corta", "texto")];
        for index in 1..MAX_QUICK_REPLIES {
            let params = QuickReplySaveParams {
                id: None,
                shortcut: format!("llena{index}"),
                text: worst.clone(),
            };
            if !save_fits_budget(&with_short, &params) {
                break;
            }
            with_short.push(reply(
                &format!("{index:032x}"),
                &params.shortcut,
                &params.text,
            ));
        }
        assert!(!save_fits_budget(
            &with_short,
            &QuickReplySaveParams {
                id: Some(short_id.clone()),
                shortcut: "corta".into(),
                text: worst,
            }
        ));
        assert!(save_fits_budget(
            &with_short,
            &QuickReplySaveParams {
                id: Some(short_id),
                shortcut: "corta".into(),
                text: "cambio corto".into(),
            }
        ));
    }
}
