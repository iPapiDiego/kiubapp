//! Los eventos de llamada no salen hacia la interfaz con la app bloqueada.
use super::BridgeState;
use crate::services::wa_protocol::{parse, Message};

fn message(line: &str) -> Message {
    parse(line.as_bytes()).expect("línea válida")
}

#[test]
fn call_events_are_forwarded_only_while_unlocked() {
    let state = BridgeState::default();
    let cases = [
        ("call_incoming", "wa://call-incoming"),
        ("call_ended", "wa://call-ended"),
        ("call_log", "wa://call-log"),
    ];
    for (event, topic) in cases {
        let line = format!(
            r#"{{"v":1,"event":"{event}","data":{{"chat_jid":"34600000001@s.whatsapp.net"}}}}"#
        );
        assert_eq!(
            state.handle(message(&line), false).map(|out| out.0),
            Some(topic)
        );
        assert!(state.handle(message(&line), true).is_none());
    }
}
