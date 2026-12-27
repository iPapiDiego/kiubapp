use serde_json::json;
use tauri::{AppHandle, Webview};

use crate::utils::error::{AppError, AppResult};

/// Distingue un campo omitido de un valor nulo recibido desde la interfaz.
pub(super) fn deserialize_optional_token<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<Option<String>, D::Error> {
    use serde::Deserialize;
    String::deserialize(deserializer).map(Some)
}

/// Cancela una consulta pendiente incluso si se bloqueó la aplicación.
#[tauri::command]
pub async fn wa_cancel_link_preview(
    window: Webview,
    app: AppHandle,
    request_id: String,
) -> AppResult<()> {
    super::lock::authorize(&window)?;
    if !super::wa_conversation::valid_preview_token(Some(&request_id)) {
        return Err(AppError::InvalidInput("Parámetros inválidos".into()));
    }
    super::wa::request(
        app,
        "link_preview_cancel",
        json!({"request_id": request_id}),
    )
    .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    #[test]
    fn send_rejects_null_and_unknown_metadata() {
        let base = serde_json::json!({"chat_jid":"123456789@s.whatsapp.net", "text":"hola", "reply_to":null, "client_id":"a4d278af-4338-4c13-9861-8902f7d0f40e"});
        assert!(
            serde_json::from_value::<super::super::wa_conversation::SendTextWithPreview>(
                base.clone()
            )
            .is_ok()
        );
        let mut invalid = base.clone();
        invalid["link_preview_token"] = serde_json::Value::Null;
        assert!(
            serde_json::from_value::<super::super::wa_conversation::SendTextWithPreview>(invalid)
                .is_err()
        );
        let mut invalid = base;
        invalid["title"] = "inventado".into();
        assert!(
            serde_json::from_value::<super::super::wa_conversation::SendTextWithPreview>(invalid)
                .is_err()
        );
    }
}
