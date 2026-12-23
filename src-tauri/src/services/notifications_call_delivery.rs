//! Entrega de los avisos de llamada: entrante, solo sonido, perdida y retirada.

use crate::services::notifications::NotificationPreferences;
use crate::services::notifications_calls::{self as calls, CallContext, CallEnd, CallNotice};
use crate::services::notifications_rules::NotificationText;
use crate::services::notifications_system::{self, SystemNotification};
use tauri::AppHandle;

fn context(prefs: &NotificationPreferences, window_focused: bool, locked: bool) -> CallContext {
    CallContext {
        enabled: prefs.enabled,
        show_content: prefs.show_content,
        locked,
        window_focused,
    }
}

fn deliver(app: &AppHandle, text: NotificationText, chat: &str, sound: bool, id: &str) {
    let notification = SystemNotification {
        title: text.title,
        body: text.body,
        sound,
        chat_jid: Some(chat.to_string()),
    };
    if notifications_system::show_identified(app, &notification, id).is_err() {
        eprintln!("No se pudo mostrar la notificación");
    }
}

/// El aviso de llamada no se agrupa ni espera: suena al momento.
pub(crate) fn show_call(
    app: &AppHandle,
    prefs: &NotificationPreferences,
    focused: bool,
    notice: &CallNotice,
    locked: bool,
) {
    let ctx = context(prefs, focused, locked);
    let id = calls::notification_id(&notice.call_id);
    if let Some(text) = calls::call_text(notice, &ctx) {
        deliver(app, text, &notice.chat_jid, prefs.sound, &id);
    } else if prefs.sound && calls::sound_only(notice, &ctx) {
        notifications_system::play_sound(&id);
    }
}

/// Retira la entrante y, si nadie contestó ni rechazó, deja la perdida sin sonido.
pub(crate) fn end_call(
    app: &AppHandle,
    prefs: &NotificationPreferences,
    focused: bool,
    end: &CallEnd,
    locked: bool,
) {
    notifications_system::withdraw(&calls::notification_id(&end.call_id));
    let id = calls::missed_id(&end.call_id);
    if end.retract_missed {
        notifications_system::withdraw(&id);
    }
    let Some(notice) = &end.missed else {
        return;
    };
    if let Some(text) = calls::missed_text(notice, &context(prefs, focused, locked)) {
        // El mismo identificador hace que un segundo final no la duplique.
        deliver(app, text, &notice.chat_jid, false, &id);
    }
}
