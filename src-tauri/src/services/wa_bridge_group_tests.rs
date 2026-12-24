use super::*;
use crate::services::wa_protocol;

#[test]
fn forwards_only_valid_group_changes_while_unlocked() {
    let bridge = BridgeState::default();
    let event = |jid: &str| {
        let line = format!(r#"{{"v":1,"event":"group_changed","data":{{"jid":"{jid}"}}}}"#);
        wa_protocol::parse(line.as_bytes()).unwrap()
    };
    assert_eq!(
        bridge.handle(event("123@g.us"), false).unwrap().0,
        "wa://group-changed"
    );
    assert!(bridge.handle(event("no-es-un-jid"), false).is_none());
    assert!(bridge.handle(event("123@g.us"), true).is_none());
}
