//! «Responder» y «Marcar como leído» desde un aviso: mismas validaciones y la
//! misma cola de envío que la conversación. Nunca con la app bloqueada:
//! una respuesta escrita entonces no se envía y se avisa de ello.

use crate::services::notification_delivery::locked;
use crate::services::notification_retract::{notify_reply_lost, reply_lost};
use crate::services::notifications::NotificationService;
use crate::services::wa_bridge::WaBridge;
use crate::services::wa_protocol::{valid_chat_jid, valid_writable_chat_jid};
use serde_json::{json, Value};
use std::sync::Arc;
use tauri::{AppHandle, Manager};

const MAX_TEXT: usize = 65_536;

/// Orden de envío, o `None` si no se puede responder.
pub(crate) fn reply_request(
    chat_jid: &str,
    text: &str,
    locked: bool,
    show_content: bool,
) -> Option<Value> {
    let text = text.trim();
    let allowed = !locked
        && show_content
        && valid_writable_chat_jid(chat_jid)
        && (1..=MAX_TEXT).contains(&text.chars().count());
    allowed.then(|| {
        json!({"chat_jid": chat_jid, "text": text, "client_id": uuid::Uuid::new_v4().to_string()})
    })
}

/// Orden de marcar leído; sin la preferencia guardada no envía recibos.
pub(crate) fn read_request(chat_jid: &str, locked: bool, receipts: bool) -> Option<Value> {
    (!locked && valid_chat_jid(chat_jid))
        .then(|| json!({"chat_jid": chat_jid, "read_receipts": receipts}))
}

fn dispatch(app: &AppHandle, cmd: &'static str, args: Value) {
    let Some(bridge) = app.try_state::<Arc<WaBridge>>() else {
        return;
    };
    let bridge = bridge.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        if bridge.request(cmd, args).is_err() {
            eprintln!("No se pudo completar la acción del aviso");
        }
    });
}

pub(crate) fn reply(app: &AppHandle, chat_jid: &str, text: &str) {
    let Some(service) = app.try_state::<NotificationService>() else {
        return;
    };
    let show_content = service.preferences().show_content && !service.shared().presentation();
    let locked = locked(app);
    if reply_lost(text, locked) {
        notify_reply_lost(app, service.shared());
        return;
    }
    if let Some(args) = reply_request(chat_jid, text, locked, show_content) {
        dispatch(app, "send_text", args);
    }
}

pub(crate) fn mark_read(app: &AppHandle, chat_jid: &str) {
    let Some(service) = app.try_state::<NotificationService>() else {
        return;
    };
    if let Some(args) = read_request(chat_jid, locked(app), service.details().read_receipts) {
        dispatch(app, "mark_read", args);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const CHAT: &str = "34600000001@s.whatsapp.net";

    #[test]
    fn replies_only_unlocked_with_content_and_valid_text() {
        let ok = reply_request(CHAT, "  hola ", false, true).unwrap();
        assert_eq!(ok["text"], "hola");
        assert!(uuid::Uuid::parse_str(ok["client_id"].as_str().unwrap()).is_ok());
        assert!(reply_request(CHAT, "hola", true, true).is_none());
        assert!(reply_request(CHAT, "hola", false, false).is_none());
        assert!(reply_request(CHAT, "   ", false, true).is_none());
        assert!(reply_request(CHAT, &"a".repeat(MAX_TEXT + 1), false, true).is_none());
        assert!(reply_request("x", "hola", false, true).is_none());
    }

    #[test]
    fn marking_read_is_refused_when_locked() {
        assert!(read_request(CHAT, true, true).is_none());
        assert_eq!(
            read_request(CHAT, false, false).unwrap()["read_receipts"],
            false
        );
    }
}
