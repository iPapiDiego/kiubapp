use super::*;

fn parse(line: &str) -> Message {
    crate::services::wa_protocol::parse(line.as_bytes()).unwrap()
}

#[test]
fn attachment_failure_codes_are_typed() {
    for (code, expected) in [
        (
            "media_unsupported_format",
            BridgeError::MediaUnsupportedFormat,
        ),
        ("media_too_large", BridgeError::MediaTooLarge),
        ("media_offline", BridgeError::MediaOffline),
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

#[test]
fn attachment_errors_serialize_as_stable_codes() {
    for (error, code) in [
        (
            crate::utils::error::AppError::MediaUnsupportedFormat,
            "media_unsupported_format",
        ),
        (
            crate::utils::error::AppError::MediaTooLarge,
            "media_too_large",
        ),
        (crate::utils::error::AppError::MediaOffline, "media_offline"),
    ] {
        assert_eq!(
            serde_json::to_value(error).unwrap(),
            serde_json::json!(code)
        );
    }
}
