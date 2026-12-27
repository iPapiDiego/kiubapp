//! Hilo de avisos: aplica las reglas, agrupa ráfagas y entrega.

use crate::services::notification_delivery::{self as delivery, Outgoing};
use crate::services::notification_details::Kind;
use crate::services::notification_events::{MessageExtras, ReactionNotice, StatusNotice};
use crate::services::notification_retract::retract;
use crate::services::notification_state::Shared;
use crate::services::notifications::{apply_unread, NotificationService};
use crate::services::notifications_call_delivery::{end_call, show_call};
use crate::services::notifications_calls::{CallEnd, CallNotice};
use crate::services::notifications_rules::{
    notification_text, should_notify, summary_text, Delivery, Grouping, Notice, NotificationText,
    NotifyContext, TextInput, BURST_MAX_MS, RATE_LIMIT_MS,
};
use crate::services::notifications_system::PendingClick;
use std::{
    collections::HashMap,
    sync::{
        mpsc::{self, Receiver},
        Arc,
    },
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager};

pub(crate) enum Signal {
    Message {
        notice: Notice,
        extras: MessageExtras,
        locked: bool,
    },
    Reaction(ReactionNotice),
    Status(StatusNotice),
    Call {
        notice: CallNotice,
        locked: bool,
    },
    CallEnded {
        end: CallEnd,
        locked: bool,
    },
    Unread {
        count: u32,
    },
    State {
        state: String,
    },
    /// Bloqueo u ocultar contenido: fuera los avisos ya entregados.
    Retract,
}

fn now_ms(origin: Instant) -> u64 {
    origin.elapsed().as_millis().min(u128::from(u64::MAX)) as u64
}

pub(crate) fn plain<'a>(
    kind: Kind,
    text: NotificationText,
    chat_jid: Option<String>,
) -> Outgoing<'a> {
    Outgoing {
        kind,
        text,
        chat_jid,
        avatars: &[],
        actions: false,
        silent: false,
        id: None,
    }
}

/// Memoria del hilo de avisos.
#[derive(Default)]
struct Worker {
    grouping: Grouping,
    last_state: String,
    /// Fotos del último mensaje de cada chat pendiente de avisar.
    avatars: HashMap<String, Vec<String>>,
    /// Último aviso de reacción por chat.
    reactions: HashMap<String, u64>,
    /// Hasta aquí llegan reacciones y estados atrasados de una reconexión.
    quiet_until_ms: u64,
}

pub(crate) fn run_worker(app: AppHandle, shared: Arc<Shared>, rx: Receiver<Signal>) {
    let origin = Instant::now();
    let mut worker = Worker::default();
    loop {
        let now = now_ms(origin);
        let timeout = match worker.grouping.next_due_ms() {
            Some(due) => Duration::from_millis(due.saturating_sub(now)),
            None => Duration::from_secs(60),
        };
        let signal = match rx.recv_timeout(timeout) {
            Ok(signal) => Some(signal),
            Err(mpsc::RecvTimeoutError::Timeout) => None,
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        };
        let now = now_ms(origin);
        if let Some(signal) = signal {
            handle_signal(&app, &shared, &mut worker, now, signal);
        }
        for due in worker.grouping.flush(now) {
            deliver(&app, &shared, &worker.avatars, due);
        }
    }
}

fn handle_state(app: &AppHandle, shared: &Shared, worker: &mut Worker, now: u64, state: String) {
    if state == "connected" {
        if worker.last_state != "connected" {
            worker.grouping.on_reconnected(now);
            worker.quiet_until_ms = now + BURST_MAX_MS;
        }
    } else {
        // Sin conexión no llegaría el final de una llamada.
        shared.ringer.stop_all();
        if state == "unpaired" || state == "logged_out" {
            retract(shared);
            worker.grouping.reset();
            worker.avatars.clear();
            worker.reactions.clear();
            // Los sonidos por chat nombran contactos de la cuenta que se cierra.
            if let Some(service) = app.try_state::<NotificationService>() {
                if !service.details().chat_sounds.is_empty() {
                    let _ = service.update_details(|d| d.chat_sounds.clear());
                }
            }
            if let Some(pending) = app.try_state::<PendingClick>() {
                pending.clear();
            }
            if let Ok(mut active) = shared.active_chat.lock() {
                *active = None;
            }
        }
    }
    worker.last_state = state;
}

/// El chat está a la vista: no hace falta avisar.
fn on_screen(app: &AppHandle, shared: &Shared, chat_jid: &str) -> bool {
    shared.focused() && !delivery::locked(app) && shared.active_chat().as_deref() == Some(chat_jid)
}

fn react(app: &AppHandle, shared: &Shared, worker: &mut Worker, now: u64, notice: ReactionNotice) {
    let recent = worker
        .reactions
        .get(&notice.chat_jid)
        .is_some_and(|at| now < at + RATE_LIMIT_MS);
    if recent
        || now < worker.quiet_until_ms
        || notice.muted
        || notice.archived
        || on_screen(app, shared, &notice.chat_jid)
    {
        return;
    }
    worker.reactions.insert(notice.chat_jid.clone(), now);
    let private = delivery::hides_content(app, shared);
    let outgoing = Outgoing {
        avatars: &notice.avatars,
        ..plain(
            Kind::Reactions,
            notice.text(private),
            Some(notice.chat_jid.clone()),
        )
    };
    delivery::send(app, shared, outgoing);
}

fn handle_signal(app: &AppHandle, shared: &Shared, worker: &mut Worker, now: u64, signal: Signal) {
    match signal {
        Signal::State { state } => handle_state(app, shared, worker, now, state),
        Signal::Unread { count } => apply_unread(app, count),
        Signal::Retract => {
            retract(shared);
            worker.avatars.clear();
        }
        Signal::Call { notice, locked } => show_call(app, shared, &notice, locked),
        Signal::CallEnded { end, locked } => end_call(app, shared, &end, locked),
        Signal::Reaction(notice) => react(app, shared, worker, now, notice),
        Signal::Status(notice) => {
            if now >= worker.quiet_until_ms {
                let private = delivery::hides_content(app, shared);
                let outgoing = Outgoing {
                    avatars: &notice.avatars,
                    ..plain(Kind::Statuses, notice.text(private), None)
                };
                delivery::send(app, shared, outgoing);
            }
        }
        Signal::Message {
            notice,
            extras,
            locked,
        } => {
            let active = shared.active_chat();
            let ctx = NotifyContext {
                enabled: shared.prefs().enabled,
                active_chat: active.as_deref(),
                window_focused: shared.focused(),
                locked,
            };
            let mentions_only = shared.details().groups_mentions_only;
            if !should_notify(&notice, &ctx)
                || !wanted(&notice, &extras, mentions_only)
                || !delivery::allowed(shared, message_kind(&notice))
            {
                return;
            }
            worker
                .avatars
                .insert(notice.chat_jid.clone(), extras.avatars);
            for due in worker.grouping.push(now, notice) {
                deliver(app, shared, &worker.avatars, due);
            }
        }
    }
}

fn message_kind(notice: &Notice) -> Kind {
    if notice.chat_jid.ends_with("@g.us") {
        Kind::Groups
    } else {
        Kind::Direct
    }
}

/// En grupos se puede limitar a menciones y respuestas.
fn wanted(notice: &Notice, extras: &MessageExtras, mentions_only: bool) -> bool {
    !mentions_only || message_kind(notice) != Kind::Groups || extras.addressed_to_me
}

fn deliver(
    app: &AppHandle,
    shared: &Shared,
    avatars: &HashMap<String, Vec<String>>,
    due: Delivery,
) {
    match due {
        Delivery::Chat { notice, count } => {
            let presentation = shared.presentation();
            let text = notification_text(&TextInput {
                show_content: shared.prefs().show_content && !presentation,
                locked: delivery::locked(app) || presentation,
                chat_name: &notice.chat_name,
                chat_kind: &notice.chat_kind,
                sender_name: &notice.sender_name,
                content: &notice.content,
                count,
            });
            let outgoing = Outgoing {
                avatars: avatars.get(&notice.chat_jid).map_or(&[], Vec::as_slice),
                actions: true,
                ..plain(message_kind(&notice), text, Some(notice.chat_jid.clone()))
            };
            delivery::send(app, shared, outgoing);
        }
        Delivery::Burst { count } => {
            delivery::send(app, shared, plain(Kind::Direct, summary_text(count), None))
        }
    }
}
