use super::*;
use crate::services::wa_protocol;

fn parse(line: &str) -> Message {
    wa_protocol::parse(line.as_bytes()).unwrap()
}

#[test]
fn correlates_responses_by_id_even_out_of_order() {
    let bridge = BridgeState::default();
    let first = bridge.register("first").unwrap();
    let second = bridge.register("second").unwrap();
    bridge.handle(
        parse(r#"{"v":1,"id":"second","ok":true,"data":{"result":2}}"#),
        false,
    );
    bridge.handle(
        parse(r#"{"v":1,"id":"first","ok":true,"data":{"result":1}}"#),
        false,
    );
    assert_eq!(
        bridge
            .wait("first", first, Duration::from_millis(20))
            .unwrap(),
        json!({"result":1})
    );
    assert_eq!(
        bridge
            .wait("second", second, Duration::from_millis(20))
            .unwrap(),
        json!({"result":2})
    );
}

#[test]
fn timeout_removes_waiter_and_disconnect_notifies_it() {
    let bridge = BridgeState::default();
    let receiver = bridge.register("lost").unwrap();
    assert_eq!(
        bridge.wait("lost", receiver, Duration::from_millis(1)),
        Err(BridgeError::Timeout)
    );
    assert!(!bridge.pending.lock().unwrap().contains_key("lost"));
    let receiver = bridge.register("closed").unwrap();
    bridge.disconnect();
    assert_eq!(
        bridge.wait("closed", receiver, Duration::from_millis(20)),
        Err(BridgeError::Unavailable)
    );
}

#[test]
fn parses_and_filters_sensitive_events_only_when_locked() {
    let bridge = BridgeState::default();
    for (event, topic) in [
        ("qr", "wa://qr"),
        ("pair_code", "wa://pair-code"),
        ("chat_upsert", "wa://chat-upsert"),
        ("presence", "wa://presence"),
    ] {
        let line = format!(
            r#"{{"v":1,"event":"{event}","data":{{"jid":"123@lid","chat":{{"jid":"123@lid"}}}}}}"#
        );
        assert!(bridge.handle(parse(&line), true).is_none());
        assert_eq!(bridge.handle(parse(&line), false).unwrap().0, topic);
    }
    for (event, topic) in [
        ("chat_remove", "wa://chat-remove"),
        ("sync_progress", "wa://sync-progress"),
        ("message_status", "wa://message-status"),
        ("message_deleted", "wa://message-deleted"),
        ("status_update", "wa://status-update"),
        ("profile_update", "wa://profile-update"),
    ] {
        let line = format!(
            r#"{{"v":1,"event":"{event}","data":{{"jid":"123@lid","chat":{{"jid":"123@lid"}}}}}}"#
        );
        assert!(bridge.handle(parse(&line), true).is_none());
        assert_eq!(bridge.handle(parse(&line), false).unwrap().0, topic);
    }
    let line = r#"{"v":1,"event":"state","data":{"state":"connected"}}"#;
    assert_eq!(
        bridge.handle(parse(line), true).unwrap(),
        ("wa://state", json!({"state":"connected"}))
    );
    assert_eq!(
        bridge.handle(parse(line), false).unwrap(),
        ("wa://state", json!({"state":"connected"}))
    );
    let detailed = r#"{"v":1,"event":"state","data":{"state":"connecting","reconnecting":true,"jid":"123@lid","history":"complete"}}"#;
    assert_eq!(
        bridge.handle(parse(detailed), true).unwrap(),
        (
            "wa://state",
            json!({"state":"connecting","reconnecting":true})
        )
    );
    assert_eq!(
        bridge.handle(parse(detailed), false).unwrap(),
        (
            "wa://state",
            json!({"state":"connecting","reconnecting":true,"jid":"123@lid","history":"complete"})
        )
    );
    assert!(wa_protocol::parse(br#"{"v":2,"event":"qr","data":{}}"#).is_none());
}

#[test]
fn reconnect_event_and_backoff_reset_follow_healthy_connection() {
    let bridge = BridgeState::default();
    bridge.handle(
        parse(r#"{"v":1,"event":"state","data":{"state":"connected"}}"#),
        false,
    );
    bridge.connection.lock().unwrap().connected_since =
        Some(Instant::now() - Duration::from_secs(61));
    let (event, healthy) = bridge.disconnect();
    assert!(healthy);
    assert_eq!(event, json!({"state":"connecting","reconnecting":true}));
    assert_eq!(bridge.reconnecting_status(), Some(event));
    let starting = parse(r#"{"v":1,"event":"state","data":{"state":"starting"}}"#);
    assert_eq!(
        bridge.handle(starting, false).unwrap().1,
        json!({"state":"connecting","reconnecting":true})
    );
    bridge.disconnect();
    assert_eq!(bridge.reconnecting_status(), None);
}

#[test]
fn sidecar_unavailable_has_stable_ipc_code() {
    let error = crate::utils::error::AppError::SidecarUnavailable;
    assert_eq!(
        serde_json::to_value(error).unwrap(),
        json!("sidecar_unavailable")
    );
}

#[test]
fn validates_lid_event_identifiers() {
    let bridge = BridgeState::default();
    for event in ["chat_upsert", "chat_remove", "presence"] {
        for (jid, accepted) in [("123@lid", true), ("bad@lid", false)] {
            let line = format!(
                r#"{{"v":1,"event":"{event}","data":{{"jid":"{jid}","chat":{{"jid":"{jid}"}}}}}}"#
            );
            assert_eq!(bridge.handle(parse(&line), false).is_some(), accepted);
        }
    }
}

#[test]
fn chat_remove_passes_merged_into_untouched() {
    let bridge = BridgeState::default();
    let line = r#"{"v":1,"event":"chat_remove","data":{"jid":"123@lid","merged_into":"456@s.whatsapp.net"}}"#;
    let (topic, data) = bridge.handle(parse(line), false).unwrap();
    assert_eq!(topic, "wa://chat-remove");
    assert_eq!(
        data,
        json!({"jid":"123@lid","merged_into":"456@s.whatsapp.net"})
    );
}

#[test]
fn suppresses_conversation_content_when_locked() {
    let bridge = BridgeState::default();
    for event in [
        "message_upsert",
        "reaction",
        "media_progress",
        "message_status",
        "message_deleted",
    ] {
        let line = format!(r#"{{"v":1,"event":"{event}","data":{{}}}}"#);
        assert!(bridge.handle(parse(&line), true).is_none());
        assert!(bridge.handle(parse(&line), false).is_some());
    }
}

#[test]
fn preserves_unsupported_error_code() {
    let bridge = BridgeState::default();
    let recv = bridge.register("unsupported").unwrap();
    bridge.handle(parse(r#"{"v":1,"id":"unsupported","ok":false,"error":{"code":"unsupported","message":"Unsupported operation"}}"#),false);
    assert_eq!(
        bridge.wait("unsupported", recv, Duration::from_millis(20)),
        Err(BridgeError::Unsupported)
    );
}
#[test]
fn suppresses_incoming_call_when_locked() {
    let bridge = BridgeState::default();
    let line = r#"{"v":1,"event":"call_incoming","data":{}}"#;
    assert!(bridge.handle(parse(line), true).is_none());
    assert!(bridge.handle(parse(line), false).is_some());
}
