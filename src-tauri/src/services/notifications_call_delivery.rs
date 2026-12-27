//! Avisos de llamada: entrante con tono repetido, perdida y retirada.

use crate::services::notification_delivery::{allowed, send, Outgoing};
use crate::services::notification_details::Kind;
use crate::services::notification_player::RING_LIMIT;
use crate::services::notification_state::Shared;
use crate::services::notifications_calls::{self as calls, CallContext, CallEnd, CallNotice};
use crate::services::notifications_system;
use tauri::AppHandle;

fn context(shared: &Shared, locked: bool) -> CallContext {
    let prefs = shared.prefs();
    CallContext {
        enabled: prefs.enabled,
        show_content: prefs.show_content && !shared.presentation(),
        locked,
        window_focused: shared.focused(),
    }
}

/// El tono lo pone la app en bucle; el aviso va mudo para no sonar dos veces.
fn ring(shared: &Shared, notice: &CallNotice, id: &str) {
    let details = shared.details();
    if !shared.prefs().sound {
        return;
    }
    let choice = details.sound_for(Kind::Calls, Some(&notice.chat_jid));
    if let Some(sound) = shared.library.resolve(choice, Kind::Calls, &details.custom) {
        shared.ringer.ring(id, &sound.path, RING_LIMIT);
    }
}

/// El aviso de llamada no se agrupa ni espera.
pub(crate) fn show_call(app: &AppHandle, shared: &Shared, notice: &CallNotice, locked: bool) {
    let ctx = context(shared, locked);
    let id = calls::notification_id(&notice.call_id);
    if notice.muted || !allowed(shared, Kind::Calls) {
        return;
    }
    let text = calls::call_text(notice, &ctx);
    if text.is_some() || calls::sound_only(notice, &ctx) {
        ring(shared, notice, &id);
    }
    if let Some(text) = text {
        send(
            app,
            shared,
            Outgoing {
                kind: Kind::Calls,
                text,
                chat_jid: Some(notice.chat_jid.clone()),
                avatars: &[],
                actions: false,
                silent: true,
                id: Some(id),
            },
        );
    }
}

/// Para el tono, retira la entrante y, si nadie contestó, deja la perdida.
pub(crate) fn end_call(app: &AppHandle, shared: &Shared, end: &CallEnd, locked: bool) {
    let ringing = calls::notification_id(&end.call_id);
    shared.ringer.stop(&ringing);
    notifications_system::withdraw(&ringing);
    let id = calls::missed_id(&end.call_id);
    if end.retract_missed {
        notifications_system::withdraw(&id);
    }
    let Some(notice) = &end.missed else {
        return;
    };
    if let Some(text) = calls::missed_text(notice, &context(shared, locked)) {
        // El mismo identificador hace que un segundo final no la duplique.
        send(
            app,
            shared,
            Outgoing {
                kind: Kind::Missed,
                text,
                chat_jid: Some(notice.chat_jid.clone()),
                avatars: &[],
                actions: false,
                silent: false,
                id: Some(id),
            },
        );
    }
}
