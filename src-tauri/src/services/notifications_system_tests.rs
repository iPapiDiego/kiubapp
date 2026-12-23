//! Pruebas puras de estado, paquete, agrupación y ruta del clic de los avisos.
use super::*;

const JID: &str = "34600000000@s.whatsapp.net";

#[test]
fn click_is_delivered_once_and_never_while_locked() {
    let pending = PendingClick::default();
    pending.set(Some(JID.into()));
    assert_eq!(pending.take(true), None);
    assert_eq!(pending.take(false), Some(JID.into()));
    assert_eq!(pending.take(false), None);
}

#[test]
fn click_without_valid_chat_only_opens_the_window() {
    let pending = PendingClick::default();
    pending.set(Some("no es un chat".into()));
    assert_eq!(pending.take(false), None);
    pending.set(Some(JID.into()));
    pending.set(None);
    assert_eq!(pending.take(false), None);
    pending.set(Some(JID.into()));
    pending.clear();
    assert_eq!(pending.take(false), None);
}

#[test]
fn status_explains_missing_bundle_and_rejected_delivery() {
    assert_eq!(status_of(Permission::Granted, false).error, None);
    assert_eq!(status_of(Permission::System, false).error, None);
    assert!(status_of(Permission::Unavailable, false).error.is_some());
    assert!(status_of(Permission::Granted, true).error.is_some());
}

#[test]
fn permission_serializes_for_the_interface() {
    let json = serde_json::to_value(status_of(Permission::NotDetermined, false));
    assert_eq!(
        json.ok(),
        Some(serde_json::json!({"permission": "not-determined", "error": null}))
    );
}

#[test]
fn only_app_bundles_may_use_the_notification_center() {
    assert!(is_app_bundle("/Applications/WhatsApp.app"));
    assert!(is_app_bundle("/x/target/debug/bundle-dev/WhatsApp.app/"));
    assert!(!is_app_bundle("/x/target/debug"));
}

#[test]
fn notifications_group_by_chat() {
    let mut notification = SystemNotification {
        title: String::new(),
        body: String::new(),
        sound: false,
        chat_jid: Some(JID.into()),
    };
    assert_eq!(notification.thread(), JID);
    notification.chat_jid = None;
    assert_eq!(notification.thread(), "resumen");
}
