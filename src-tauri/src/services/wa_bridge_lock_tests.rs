use super::BridgeState;
use crate::services::wa_protocol::Message;
use serde_json::json;

#[test]
fn locked_bridge_emits_only_sanitized_state() {
    let state = BridgeState::default();
    for event in [
        "message_status",
        "message_deleted",
        "chat_remove",
        "status_update",
        "profile_update",
        "sync_progress",
        "chat_upsert",
        "qr",
    ] {
        let message = Message {
            v: 1,
            id: None,
            ok: None,
            error: json!(null),
            event: Some(event.into()),
            data: json!({"jid":"1@s.whatsapp.net","id":"private"}),
        };
        assert!(state.handle(message, true).is_none(), "{event}");
    }
    let message = Message {
        v: 1,
        id: None,
        ok: None,
        error: json!(null),
        event: Some("state".into()),
        data: json!({"state":"connected","jid":"1@s.whatsapp.net"}),
    };
    let (_, data) = state.handle(message, true).unwrap();
    assert!(data.get("jid").is_none());
}
