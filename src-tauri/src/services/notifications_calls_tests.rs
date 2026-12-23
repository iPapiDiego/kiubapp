//! Pruebas del aviso nativo de llamada.
use super::*;
use serde_json::json;

fn notice(muted: bool) -> CallNotice {
    CallNotice::from_event(&json!({
        "call_id": "abc", "chat_jid": "34600000001@s.whatsapp.net",
        "name": "Persona de prueba", "kind": "voice", "muted": muted
    }))
    .expect("evento válido")
}

fn context() -> CallContext {
    CallContext {
        enabled: true,
        show_content: true,
        locked: false,
        window_focused: false,
    }
}

#[test]
fn shows_the_name_only_when_unlocked_and_allowed() {
    let text = call_text(&notice(false), &context()).expect("aviso");
    assert_eq!(text.title, "Persona de prueba");
    assert_eq!(text.body, "Llamada entrante. Contesta en tu teléfono");
    for (locked, show_content) in [(true, true), (false, false)] {
        let ctx = CallContext {
            locked,
            show_content,
            ..context()
        };
        let text = call_text(&notice(false), &ctx).expect("aviso");
        assert_eq!(text.title, "WhatsApp");
        assert!(!text.body.contains("Persona"));
    }
}

#[test]
fn muted_disabled_or_focused_do_not_notify() {
    assert!(call_text(&notice(true), &context()).is_none());
    let disabled = CallContext {
        enabled: false,
        ..context()
    };
    assert!(call_text(&notice(false), &disabled).is_none());
    let focused = CallContext {
        window_focused: true,
        ..context()
    };
    assert!(call_text(&notice(false), &focused).is_none());
    let locked = CallContext {
        window_focused: true,
        locked: true,
        ..context()
    };
    assert!(call_text(&notice(false), &locked).is_some());
}

#[test]
fn invalid_events_are_ignored() {
    assert!(
        CallNotice::from_event(&json!({"call_id": "", "chat_jid": "1@s.whatsapp.net"})).is_none()
    );
    assert!(CallNotice::from_event(&json!({"call_id": "a", "chat_jid": "no"})).is_none());
}

#[test]
fn focused_only_sounds_when_the_alert_is_on_screen() {
    let focused = CallContext {
        window_focused: true,
        ..context()
    };
    assert!(sound_only(&notice(false), &focused));
    assert!(!sound_only(&notice(true), &focused));
    assert!(!sound_only(&notice(false), &context()));
    let locked = CallContext {
        locked: true,
        ..focused
    };
    assert!(!sound_only(&notice(false), &locked));
}

#[test]
fn missed_keeps_the_privacy_rules() {
    let text = missed_text(&notice(false), &context()).expect("aviso");
    assert_eq!(text.title, "Persona de prueba");
    assert_eq!(text.body, "Llamada perdida");
    assert!(missed_text(&notice(true), &context()).is_none());
    let locked = CallContext {
        locked: true,
        ..context()
    };
    assert_eq!(
        missed_text(&notice(false), &locked).expect("aviso").title,
        "WhatsApp"
    );
}

#[test]
fn only_an_unanswered_end_leaves_a_missed_notice() {
    let end = |reason: &str, missed: bool| {
        CallEnd::from_event(&json!({
            "call_id": "abc", "chat_jid": "34600000001@s.whatsapp.net",
            "name": "x", "kind": "video", "reason": reason, "missed": missed
        }))
        .expect("evento válido")
    };
    assert!(end("terminated", true).missed.is_some());
    for (reason, missed) in [
        ("terminated", false),
        ("accepted_elsewhere", false),
        ("rejected", false),
        ("logged", true),
    ] {
        assert!(end(reason, missed).missed.is_none());
    }
    assert!(end("logged", false).retract_missed);
    assert!(!end("logged", true).retract_missed);
}
