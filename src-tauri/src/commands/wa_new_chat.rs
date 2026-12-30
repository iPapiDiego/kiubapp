//! Contactos locales y comprobación explícita de un número.
use super::wa::{authorize, request};
use crate::utils::error::{AppError, AppResult};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::future::Future;
use tauri::{AppHandle, Webview};

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct NewChatParams {
    pub action: String,
    #[serde(default)]
    pub input: String,
}
impl NewChatParams {
    fn valid(&self) -> bool {
        match self.action.as_str() {
            "contacts" => self.input.is_empty(),
            "prepare" | "lookup" => !self.input.is_empty() && self.input.len() <= 2048,
            _ => false,
        }
    }
}

#[derive(Deserialize, Serialize)]
pub struct NewChatContact {
    jid: String,
    name: String,
    phone: String,
    #[serde(default)]
    saved: bool,
    #[serde(default)]
    own: bool,
}
#[derive(Deserialize, Serialize)]
pub struct NewChatResult {
    status: String,
    #[serde(default)]
    jid: Option<String>,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    phone: Option<String>,
    #[serde(default)]
    avatar: Option<String>,
    #[serde(default)]
    own: bool,
    #[serde(default)]
    contacts: Vec<NewChatContact>,
}

async fn send_validated<F, Fut>(params: NewChatParams, send: F) -> AppResult<Value>
where
    F: FnOnce(Value) -> Fut,
    Fut: Future<Output = AppResult<Value>>,
{
    if !params.valid() {
        return Err(AppError::InvalidInput("Consulta inválida".into()));
    }
    send(json!(params)).await
}

/// Consulta contactos guardados o comprueba un único número sin registrar datos personales.
#[tauri::command]
pub async fn wa_new_chat(
    window: Webview,
    app: AppHandle,
    params: NewChatParams,
) -> AppResult<NewChatResult> {
    authorize(&window, &app)?;
    let data = send_validated(params, |args| request(app.clone(), "new_chat", args)).await?;
    authorize(&window, &app)?;
    serde_json::from_value(data)
        .map_err(|_| AppError::Internal("No se pudo comprobar el contacto".into()))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn new_chat_validation_rejects_extra_or_invalid_input() {
        assert!(NewChatParams {
            action: "lookup".into(),
            input: "+51999111222".into()
        }
        .valid());
        assert!(!NewChatParams {
            action: "lookup".into(),
            input: "".into()
        }
        .valid());
        assert!(!NewChatParams {
            action: "contacts".into(),
            input: "123".into()
        }
        .valid());
        assert!(serde_json::from_value::<NewChatParams>(
            json!({"action":"lookup","input":"1","extra":true})
        )
        .is_err());
    }

    #[test]
    fn new_chat_sends_one_validated_request_to_fake_bridge() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        let count = AtomicUsize::new(0);
        let count_ref = &count;
        let result = tauri::async_runtime::block_on(send_validated(
            NewChatParams {
                action: "lookup".into(),
                input: "+51999111222".into(),
            },
            |args| async move {
                count_ref.fetch_add(1, Ordering::SeqCst);
                assert_eq!(args["action"], "lookup");
                Ok(json!({"status":"not_found"}))
            },
        ));
        assert_eq!(count.load(Ordering::SeqCst), 1);
        assert_eq!(result.unwrap()["status"], "not_found");
    }
}
