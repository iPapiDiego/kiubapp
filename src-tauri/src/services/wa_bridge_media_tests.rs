use super::*;
use crate::services::wa_protocol;

fn parse(line: &str) -> Message {
    wa_protocol::parse(line.as_bytes()).unwrap()
}

#[test]
fn media_errors_are_allowlisted() {
    for (code, expected) in [
        ("media_gone", BridgeError::MediaGone),
        (
            "media_phone_unreachable",
            BridgeError::MediaPhoneUnreachable,
        ),
        ("unrecognized_sensitive_code", BridgeError::Rejected),
    ] {
        let bridge = BridgeState::default();
        let recv = bridge.register("test").unwrap();
        let json = format!(
            r#"{{"v":1,"id":"test","ok":false,"error":{{"code":"{code}","message":"ignored"}}}}"#
        );
        bridge.handle(parse(&json), false);
        assert_eq!(
            bridge.wait("test", recv, std::time::Duration::from_secs(1)),
            Err(expected)
        );
    }
}
