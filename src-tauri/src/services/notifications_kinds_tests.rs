use super::*;

fn notice(kind: &str) -> Notice {
    Notice {
        chat_jid: "123@s.whatsapp.net".into(),
        chat_name: "Ana".into(),
        chat_kind: "direct".into(),
        sender_name: "Ana".into(),
        from_me: false,
        live: true,
        muted: false,
        archived: false,
        edited: false,
        kind: kind.into(),
        content: "hola".into(),
    }
}

fn context() -> NotifyContext<'static> {
    NotifyContext {
        enabled: true,
        active_chat: None,
        window_focused: false,
        locked: false,
    }
}

#[test]
fn waiting_and_system_messages_never_notify() {
    let ctx = context();
    assert!(should_notify(&notice("text"), &ctx));
    for kind in ["waiting", "system", "deleted"] {
        assert!(!should_notify(&notice(kind), &ctx), "{kind}");
    }
}
