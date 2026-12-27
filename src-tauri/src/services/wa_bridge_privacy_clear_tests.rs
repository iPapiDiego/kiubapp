use super::BridgeState;
use crate::services::wa_protocol;
use serde_json::json;

#[test]
fn locked_events_never_expose_avatar_content_across_fast_transitions() {
    let state = BridgeState::default();
    let line = br#"{"v":1,"event":"avatar_changed","data":{"jid":"12345678@s.whatsapp.net","png":"private"}}"#;
    for _ in 0..3 {
        assert!(state
            .handle(wa_protocol::parse(line).unwrap(), true)
            .is_none());
        let (topic, data) = state
            .handle(wa_protocol::parse(line).unwrap(), false)
            .unwrap();
        assert_eq!(topic, "wa://avatar-changed");
        assert_eq!(data, json!({"jid":"12345678@s.whatsapp.net"}));
    }
}
