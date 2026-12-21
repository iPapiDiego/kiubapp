use super::*;

#[test]
fn validates_voice_target_and_send_identifiers() {
    assert!(valid_writable_chat_jid("123@s.whatsapp.net"));
    assert!(!valid_writable_chat_jid("123@newsletter"));
    assert!(!valid_writable_chat_jid("123@broadcast"));
    let id = "a4d278af-4338-4c13-9861-8902f7d0f40e";
    assert!(valid_send(id, &None));
    assert!(valid_send(id, &Some("message-1".into())));
    assert!(!valid_send("not-a-uuid", &None));
    assert!(!valid_send(id, &Some("".into())));
    assert!(!valid_send(id, &Some("x".repeat(257))));
}
