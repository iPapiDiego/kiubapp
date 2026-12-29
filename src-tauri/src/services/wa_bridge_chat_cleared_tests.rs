use super::*;
use crate::services::wa_protocol;

fn parse(line: &str) -> Message {
    wa_protocol::parse(line.as_bytes()).unwrap()
}

#[test]
fn delivers_chat_cleared_only_when_unlocked_and_valid() {
    let bridge = BridgeState::default();
    let line =
        r#"{"v":1,"event":"chat_cleared","data":{"chat_jid":"123@g.us","before":1700000000}}"#;
    assert!(bridge.handle(parse(line), true).is_none());
    let (topic, data) = bridge.handle(parse(line), false).unwrap();
    assert_eq!(topic, "wa://chat-cleared");
    assert_eq!(data["chat_jid"], "123@g.us");
    assert_eq!(data["before"], 1700000000);
    for data in [
        r#"{"chat_jid":"bad@lid","before":1700000000}"#,
        r#"{"chat_jid":"","before":1700000000}"#,
        r#"{"chat_jid":"123@s.whatsapp.net"}"#,
        r#"{"chat_jid":"123@s.whatsapp.net","before":0}"#,
        r#"{"chat_jid":"123@s.whatsapp.net","before":-5}"#,
        r#"{"chat_jid":"123@s.whatsapp.net","before":1.5}"#,
        r#"{"chat_jid":"123@s.whatsapp.net","before":"1700000000"}"#,
        r#"{"before":1700000000}"#,
    ] {
        let line = format!(r#"{{"v":1,"event":"chat_cleared","data":{data}}}"#);
        assert!(bridge.handle(parse(&line), false).is_none(), "{data}");
    }
}
