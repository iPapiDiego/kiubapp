//! Pruebas de las reglas puras de notificaciones, agrupación, textos y contador.
use super::*;
use serde_json::json;

fn notice(jid: &str) -> Notice {
    Notice {
        chat_jid: jid.to_string(),
        chat_name: "Ana".into(),
        chat_kind: "direct".into(),
        sender_name: "Ana".into(),
        from_me: false,
        live: true,
        muted: false,
        archived: false,
        edited: false,
        kind: "text".into(),
        content: "hola".into(),
    }
}

fn ctx<'a>(active: Option<&'a str>, focused: bool) -> NotifyContext<'a> {
    NotifyContext {
        enabled: true,
        active_chat: active,
        window_focused: focused,
        locked: false,
    }
}

#[test]
fn notifies_only_eligible_live_incoming_messages() {
    let base = notice("123@s.whatsapp.net");
    assert!(should_notify(&base, &ctx(None, false)));
    assert!(should_notify(
        &base,
        &ctx(Some("123@s.whatsapp.net"), false)
    ));
    assert!(should_notify(&base, &ctx(Some("999@s.whatsapp.net"), true)));
    assert!(!should_notify(
        &base,
        &ctx(Some("123@s.whatsapp.net"), true)
    ));
    assert!(!should_notify(
        &base,
        &NotifyContext {
            enabled: false,
            active_chat: None,
            window_focused: false,
            locked: false,
        }
    ));
    let cases: Vec<Notice> = vec![
        Notice {
            from_me: true,
            ..base.clone()
        },
        Notice {
            live: false,
            ..base.clone()
        },
        Notice {
            muted: true,
            ..base.clone()
        },
        Notice {
            archived: true,
            ..base.clone()
        },
        Notice {
            edited: true,
            ..base.clone()
        },
        Notice {
            kind: "deleted".into(),
            ..base.clone()
        },
        Notice {
            chat_jid: "123@newsletter".into(),
            chat_kind: "channel".into(),
            ..base.clone()
        },
        Notice {
            chat_jid: "123@broadcast".into(),
            chat_kind: "broadcast".into(),
            ..base.clone()
        },
        Notice {
            chat_jid: "status@broadcast".into(),
            chat_kind: "status".into(),
            ..base.clone()
        },
    ];
    for case in cases {
        assert!(!should_notify(&case, &ctx(None, false)), "{case:?}");
    }
    let group = Notice {
        chat_jid: "123-456@g.us".into(),
        chat_kind: "group".into(),
        ..base.clone()
    };
    assert!(should_notify(&group, &ctx(None, false)));
    let locked = NotifyContext {
        locked: true,
        ..ctx(Some("123@s.whatsapp.net"), true)
    };
    assert!(should_notify(&base, &locked));
}

#[test]
fn parses_event_and_defaults_conservative() {
    let event = json!({
        "live": true,
        "muted": false,
        "archived": false,
        "chat_name": "Ana",
        "chat_kind": "direct",
        "preview": "hola",
        "message": {"chat_jid": "123@s.whatsapp.net", "sender_name": "Ana", "from_me": false, "edited": false, "kind": "text"}
    });
    let parsed = Notice::from_event(&event).unwrap();
    assert_eq!(parsed.chat_jid, "123@s.whatsapp.net");
    assert_eq!(parsed.content, "hola");
    assert!(parsed.live);
    let missing = json!({"message": {"chat_jid": "123@s.whatsapp.net"}});
    let parsed = Notice::from_event(&missing).unwrap();
    assert!(!parsed.live);
    assert!(!should_notify(&parsed, &ctx(None, false)));
    assert!(Notice::from_event(&json!({})).is_none());
}

#[test]
fn generic_texts_by_default_and_with_content() {
    let input = TextInput {
        show_content: false,
        locked: false,
        chat_name: "Ana",
        chat_kind: "direct",
        sender_name: "Ana",
        content: "hola",
        count: 1,
    };
    assert_eq!(
        notification_text(&input),
        NotificationText {
            title: "KiubApp".into(),
            body: "Mensaje nuevo".into()
        }
    );
    let grouped = TextInput { count: 3, ..input };
    assert_eq!(notification_text(&grouped).body, "3 mensajes nuevos");
    let content = TextInput {
        show_content: true,
        locked: false,
        chat_name: "Ana",
        chat_kind: "direct",
        sender_name: "Ana",
        content: "hola\nmundo",
        count: 1,
    };
    assert_eq!(
        notification_text(&content),
        NotificationText {
            title: "Ana".into(),
            body: "hola mundo".into()
        }
    );
    let group = TextInput {
        chat_kind: "group",
        chat_name: "Equipo",
        sender_name: "Luis",
        ..content
    };
    assert_eq!(
        notification_text(&group),
        NotificationText {
            title: "Equipo".into(),
            body: "Luis: hola mundo".into()
        }
    );
    let locked = TextInput {
        locked: true,
        ..content
    };
    assert_eq!(
        notification_text(&locked),
        NotificationText {
            title: "KiubApp".into(),
            body: "Mensaje nuevo".into()
        }
    );
    let no_name = TextInput {
        chat_name: "   ",
        ..content
    };
    assert_eq!(notification_text(&no_name).title, "KiubApp");
    assert_eq!(
        summary_text(4),
        NotificationText {
            title: "KiubApp".into(),
            body: "4 mensajes nuevos".into()
        }
    );
    assert_eq!(summary_text(1).body, "Mensaje nuevo");
}

#[test]
fn groups_per_chat_with_three_second_limit() {
    let mut grouping = Grouping::default();
    let first = grouping.push(1_000, notice("a@s.whatsapp.net"));
    assert_eq!(first.len(), 1);
    assert_eq!(
        first[0],
        Delivery::Chat {
            notice: notice("a@s.whatsapp.net"),
            count: 1
        }
    );
    assert!(grouping.push(1_500, notice("a@s.whatsapp.net")).is_empty());
    let second_chat = grouping.push(1_500, notice("b@s.whatsapp.net"));
    assert_eq!(second_chat.len(), 1);
    assert!(grouping.push(2_000, notice("a@s.whatsapp.net")).is_empty());
    assert_eq!(grouping.next_due_ms(), Some(4_000));
    assert!(grouping.flush(3_999).is_empty());
    let grouped = grouping.flush(4_000);
    assert_eq!(grouped.len(), 1);
    let Delivery::Chat {
        count,
        notice: last,
    } = &grouped[0]
    else {
        panic!("esperaba aviso de chat");
    };
    assert_eq!(*count, 2);
    assert_eq!(last.chat_jid, "a@s.whatsapp.net");
    let next = grouping.push(5_000, notice("a@s.whatsapp.net"));
    assert_eq!(next.len(), 0);
    let after = grouping.push(7_000, notice("a@s.whatsapp.net"));
    assert_eq!(after.len(), 1);
    let Delivery::Chat { count, .. } = &after[0] else {
        panic!("esperaba aviso")
    };
    assert_eq!(*count, 2);
    let mut edge = Grouping::default();
    assert_eq!(edge.push(0, notice("c@s.whatsapp.net")).len(), 1);
    assert!(edge.push(1_000, notice("c@s.whatsapp.net")).is_empty());
    assert!(edge.push(2_000, notice("c@s.whatsapp.net")).is_empty());
    let at_deadline = edge.push(3_000, notice("c@s.whatsapp.net"));
    assert_eq!(at_deadline.len(), 1);
    let Delivery::Chat { count, .. } = &at_deadline[0] else {
        panic!("esperaba aviso")
    };
    assert_eq!(*count, 3);
}

#[test]
fn reconnect_burst_becomes_a_single_summary() {
    let mut grouping = Grouping::default();
    grouping.on_reconnected(10_000);
    assert!(grouping.push(10_100, notice("a@s.whatsapp.net")).is_empty());
    assert!(grouping.push(10_200, notice("b@s.whatsapp.net")).is_empty());
    assert!(grouping.push(10_300, notice("a@s.whatsapp.net")).is_empty());
    assert_eq!(grouping.next_due_ms(), Some(11_000));
    let deliveries = grouping.flush(11_000);
    assert_eq!(deliveries, vec![Delivery::Burst { count: 3 }]);
    assert_eq!(grouping.next_due_ms(), None);
    let normal = grouping.push(11_001, notice("a@s.whatsapp.net"));
    assert_eq!(normal.len(), 1);
}

#[test]
fn burst_is_capped_and_discarded_when_idle() {
    let mut grouping = Grouping::default();
    grouping.on_reconnected(1_000);
    assert!(grouping.push(2_000, notice("a@s.whatsapp.net")).is_empty());
    assert!(grouping.push(2_200, notice("b@s.whatsapp.net")).is_empty());
    assert_eq!(grouping.next_due_ms(), Some(2_900));
    assert!(grouping.flush(2_899).is_empty());
    assert_eq!(grouping.flush(2_900), vec![Delivery::Burst { count: 2 }]);
    grouping.on_reconnected(1_000);
    assert!(grouping.push(2_000, notice("a@s.whatsapp.net")).is_empty());
    assert!(grouping.push(5_000, notice("b@s.whatsapp.net")).is_empty());
    assert!(grouping.push(5_500, notice("c@s.whatsapp.net")).is_empty());
    assert_eq!(grouping.next_due_ms(), Some(6_000));
    assert_eq!(grouping.flush(6_000), vec![Delivery::Burst { count: 3 }]);
    grouping.on_reconnected(20_000);
    assert!(grouping.flush(BURST_MAX_MS + 20_000).is_empty());
    let direct = grouping.push(BURST_MAX_MS + 20_001, notice("a@s.whatsapp.net"));
    assert_eq!(direct.len(), 1);
}

#[test]
fn unread_counter_caps_and_parses_events() {
    assert_eq!(
        unread_display(0),
        UnreadDisplay {
            badge: None,
            tooltip: "KiubApp".into()
        }
    );
    assert_eq!(
        unread_display(7),
        UnreadDisplay {
            badge: Some(7),
            tooltip: "KiubApp · 7 sin leer".into()
        }
    );
    assert_eq!(unread_display(5000).badge, Some(999));
    assert_eq!(unread_display(5000).tooltip, "KiubApp · 999 sin leer");
    assert_eq!(parse_unread_event(&json!({"count": 12})), Some(12));
    assert_eq!(
        parse_unread_event(&json!({"count": 5000000000u64})),
        Some(u32::MAX)
    );
    assert_eq!(parse_unread_event(&json!({"count": -1})), None);
    assert_eq!(parse_unread_event(&json!({})), None);
}

#[test]
fn generic_texts_use_the_name_chosen_by_the_user() {
    crate::services::identity::TEST_NAME.set(Some("Mi chat".into()));
    assert_eq!(unread_display(0).tooltip, "Mi chat");
    assert_eq!(unread_display(2).tooltip, "Mi chat · 2 sin leer");
    crate::services::identity::TEST_NAME.set(None);
}
