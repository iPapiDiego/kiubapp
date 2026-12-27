use super::BridgeState;
use crate::services::wa_protocol;

#[test]
fn avatar_changes_are_validated_and_hidden_when_locked() {
    let state = BridgeState::default();
    let valid = br#"{"v":1,"event":"avatar_changed","data":{"jid":"12345678@s.whatsapp.net"}}"#;
    assert!(state
        .handle(wa_protocol::parse(valid).unwrap(), true)
        .is_none());
    assert_eq!(
        state
            .handle(wa_protocol::parse(valid).unwrap(), false)
            .unwrap()
            .0,
        "wa://avatar-changed"
    );
    let invalid = br#"{"v":1,"event":"avatar_changed","data":{"jid":"invalid"}}"#;
    assert!(state
        .handle(wa_protocol::parse(invalid).unwrap(), false)
        .is_none());
}
