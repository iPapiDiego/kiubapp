//! Comandos de borradores privados del shell desbloqueado.
use crate::{
    commands::wa::authorize,
    services::{
        drafts::{Draft, DraftService},
        lock::LockService,
        wa_bridge::WaBridge,
        wa_protocol::valid_chat_jid,
    },
    utils::error::{AppError, AppResult},
};
use serde_json::Value;
use std::sync::Arc;
use tauri::{AppHandle, Manager, Webview};

fn invalid() -> AppError {
    AppError::InvalidInput("Borrador inválido".into())
}
fn valid(d: &Draft) -> bool {
    if !valid_chat_jid(&d.chat_jid) || d.text.chars().count() > 65536 || d.mentions.len() > 50 {
        return false;
    }
    let units: Vec<u16> = d.text.encode_utf16().collect();
    d.mentions.iter().all(|m| {
        m.start < m.end
            && m.end <= units.len()
            && m.label.len() <= 1024
            && m.jid.len() <= 512
            && valid_chat_jid(&m.jid)
            && units[m.start..m.end]
                .iter()
                .copied()
                .eq(m.label.encode_utf16())
    })
}

/// Devuelve la generación actual de la cuenta.
#[tauri::command]
pub fn wa_draft_generation(window: Webview, app: AppHandle) -> AppResult<(u64, u64)> {
    authorize(&window, &app)?;
    app.state::<Arc<DraftService>>()
        .session()
        .ok_or_else(invalid)
}

/// Acepta un cambio únicamente mientras el bloqueo continúa abierto.
#[tauri::command]
pub fn wa_draft_update(
    window: Webview,
    app: AppHandle,
    generation: u64,
    revision: u64,
    draft: Draft,
    immediate: bool,
) -> AppResult<()> {
    authorize(&window, &app)?;
    if revision == 0 || revision > 9_007_199_254_740_991 || !valid(&draft) {
        return Err(invalid());
    }
    let service = app.state::<Arc<DraftService>>().inner().clone();
    let bridge = app.state::<Arc<WaBridge>>().inner().clone();
    let accepted = app.state::<LockService>().with_lock_state(|locked| {
        !locked && service.queue(bridge, generation, revision, draft, immediate)
    })?;
    if accepted {
        Ok(())
    } else {
        Err(invalid())
    }
}

/// Recupera un solo chat y vuelve a comprobar bloqueo y generación al terminar.
#[tauri::command]
pub async fn wa_draft_get(
    window: Webview,
    app: AppHandle,
    generation: u64,
    jid: String,
) -> AppResult<Value> {
    authorize(&window, &app)?;
    if !valid_chat_jid(&jid) {
        return Err(invalid());
    }
    let service = app.state::<Arc<DraftService>>().inner().clone();
    let bridge = app.state::<Arc<WaBridge>>().inner().clone();
    let worker = service.clone();
    let value = tauri::async_runtime::spawn_blocking(move || worker.read(bridge, jid, generation))
        .await
        .map_err(|_| invalid())?
        .ok_or_else(invalid)?;
    authorize(&window, &app)?;
    if service.generation() != Some(generation) {
        return Err(invalid());
    }
    Ok(value)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::drafts::DraftMention;

    #[test]
    fn validates_limits_and_utf16_spans() {
        let mut draft = Draft {
            chat_jid: "123@g.us".into(),
            text: "👋 @Ana".into(),
            mentions: vec![DraftMention {
                start: 3,
                end: 7,
                label: "@Ana".into(),
                jid: "12345@s.whatsapp.net".into(),
            }],
        };
        assert!(valid(&draft));
        draft.mentions[0].start = 2;
        assert!(!valid(&draft));
        draft.mentions.clear();
        draft.text = "x".repeat(65537);
        assert!(!valid(&draft));
        draft.text = "x".into();
        draft.mentions = (0..51)
            .map(|_| DraftMention {
                start: 0,
                end: 1,
                label: "x".into(),
                jid: "12345@s.whatsapp.net".into(),
            })
            .collect();
        assert!(!valid(&draft));
    }
}
