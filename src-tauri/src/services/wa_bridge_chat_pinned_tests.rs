use super::*;
use crate::services::wa_protocol;

fn parse(line: &str) -> Message {
    wa_protocol::parse(line.as_bytes()).unwrap()
}

#[test]
fn delivers_pinned_events_only_when_unlocked_and_valid() {
    let bridge = BridgeState::default();
    for data in [
        r#"{"chat_jid":"123@lid","pinned":{"id":"m1","preview":"hola"}}"#,
        r#"{"chat_jid":"123@g.us","pinned":null}"#,
    ] {
        let line = format!(r#"{{"v":1,"event":"chat_pinned","data":{data}}}"#);
        assert!(bridge.handle(parse(&line), true).is_none());
        assert_eq!(
            bridge.handle(parse(&line), false).unwrap().0,
            "wa://chat-pinned"
        );
    }
    for data in [
        r#"{"chat_jid":"bad@lid","pinned":null}"#,
        r#"{"chat_jid":"","pinned":{"id":"m1","preview":"hola"}}"#,
        r#"{"pinned":null}"#,
    ] {
        let line = format!(r#"{{"v":1,"event":"chat_pinned","data":{data}}}"#);
        assert!(bridge.handle(parse(&line), false).is_none());
    }
}
