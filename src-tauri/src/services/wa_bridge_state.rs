//! Estado comprobable del puente, independiente del proceso y de Tauri.
use super::wa_protocol::{valid_chat_jid, Message};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::{
        mpsc::{self, Receiver, Sender},
        Mutex,
    },
    time::{Duration, Instant},
};

/// Errores internos del transporte; nunca incluyen datos del protocolo.
#[derive(Debug, PartialEq, Eq)]
pub enum BridgeError {
    Unavailable,
    Timeout,
    Rejected,
    Unsupported,
    MediaGone,
    MediaPhoneUnreachable,
    /// Formato de adjunto no admitido; código estable del sidecar.
    MediaUnsupportedFormat,
    /// Adjunto demasiado grande; código estable del sidecar.
    MediaTooLarge,
    /// Sidecar sin conexión al intentar enviar un adjunto.
    MediaOffline,
    /// El sidecar no pudo borrar la sesión local.
    LocalDelete,
}
type Pending = HashMap<String, Sender<Result<Value, BridgeError>>>;

#[derive(Default)]
struct Connection {
    ever_connected: bool,
    reconnecting: bool,
    connected_since: Option<Instant>,
    failures: u32,
    last_state: &'static str,
}

/// Correlación de solicitudes y estado de conexión compartidos por el supervisor.
#[derive(Default)]
pub struct BridgeState {
    pending: Mutex<Pending>,
    connection: Mutex<Connection>,
    /// Llamada que suena ahora; caduca sola si no llega `call_ended`.
    ringing: Mutex<Option<Instant>>,
}

impl BridgeState {
    pub fn register(&self, id: &str) -> Result<Receiver<Result<Value, BridgeError>>, BridgeError> {
        let (sender, receiver) = mpsc::channel();
        self.pending
            .lock()
            .map_err(|_| BridgeError::Unavailable)?
            .insert(id.into(), sender);
        Ok(receiver)
    }
    pub fn wait(
        &self,
        id: &str,
        receiver: Receiver<Result<Value, BridgeError>>,
        timeout: Duration,
    ) -> Result<Value, BridgeError> {
        let result = match receiver.recv_timeout(timeout) {
            Ok(response) => response,
            Err(mpsc::RecvTimeoutError::Timeout) => Err(BridgeError::Timeout),
            Err(mpsc::RecvTimeoutError::Disconnected) => Err(BridgeError::Unavailable),
        };
        self.remove(id);
        result
    }
    pub fn remove(&self, id: &str) {
        if let Ok(mut pending) = self.pending.lock() {
            pending.remove(id);
        }
    }
    /// Último estado sanitizado de la conexión, para el informe de fallos.
    pub fn connection_state(&self) -> &'static str {
        self.connection.lock().map_or("other", |connection| {
            if connection.last_state.is_empty() {
                "starting"
            } else {
                connection.last_state
            }
        })
    }
    /// Hay una llamada entrante sonando.
    pub fn ringing(&self) -> bool {
        self.ringing
            .lock()
            .is_ok_and(|since| since.is_some_and(|at| at.elapsed() < Duration::from_secs(90)))
    }
    fn track_call(&self, event: &str) {
        let since = match event {
            "call_incoming" => Some(Instant::now()),
            "call_ended" => None,
            _ => return,
        };
        if let Ok(mut ringing) = self.ringing.lock() {
            *ringing = since;
        }
    }
    /// Número de peticiones vivas; usado para drenar envíos antes de reiniciar.
    pub fn pending_count(&self) -> usize {
        self.pending
            .lock()
            .map(|pending| pending.len())
            .unwrap_or(0)
    }
    pub fn disconnect(&self) -> (Value, bool) {
        if let Ok(mut pending) = self.pending.lock() {
            pending.clear();
        }
        let mut state = match self.connection.lock() {
            Ok(state) => state,
            Err(_) => return (json!({"state":"connecting"}), false),
        };
        let healthy = state
            .connected_since
            .take()
            .is_some_and(|since| since.elapsed() >= Duration::from_secs(60));
        if healthy {
            state.failures = 0;
        }
        state.failures = state.failures.saturating_add(1);
        state.reconnecting = state.ever_connected;
        (
            if state.reconnecting {
                json!({"state":"connecting", "reconnecting":true})
            } else {
                json!({"state":"connecting"})
            },
            healthy,
        )
    }
    #[cfg(test)]
    pub fn reconnecting_status(&self) -> Option<Value> {
        let state = self.connection.lock().ok()?;
        (state.reconnecting && state.failures < 2)
            .then(|| json!({"state":"connecting", "reconnecting":true}))
    }
    /// Delivers a response or returns a validated UI event, suppressing secrets while locked.
    pub fn handle(&self, message: Message, locked: bool) -> Option<(&'static str, Value)> {
        if let (Some(id), Some(ok)) = (message.id, message.ok) {
            if let Ok(mut pending) = self.pending.lock() {
                if let Some(sender) = pending.remove(&id) {
                    let _ = sender.send(if ok {
                        Ok(message.data)
                    } else {
                        Err(match message.error.get("code").and_then(Value::as_str) {
                            Some("unsupported") => BridgeError::Unsupported,
                            Some("media_gone") => BridgeError::MediaGone,
                            Some("media_phone_unreachable") => BridgeError::MediaPhoneUnreachable,
                            Some("media_unsupported_format") => BridgeError::MediaUnsupportedFormat,
                            Some("media_too_large") => BridgeError::MediaTooLarge,
                            Some("media_offline") => BridgeError::MediaOffline,
                            Some("local_delete_failed") => BridgeError::LocalDelete,
                            _ => BridgeError::Rejected,
                        })
                    });
                }
            }
            return None;
        }
        let event = message.event?;
        self.track_call(&event);
        let mut data = message.data;
        if locked && event != "state" {
            return None;
        }
        if locked {
            let mut sanitized = json!({"state": data.get("state")?});
            if let Some(reconnecting) = data.get("reconnecting").and_then(Value::as_bool) {
                sanitized["reconnecting"] = json!(reconnecting);
            }
            data = sanitized;
        }
        match event.as_str() {
            "state" => {
                let incoming = data.get("state")?.as_str()?;
                let mut connection = self.connection.lock().ok()?;
                connection.last_state = match incoming {
                    "starting" => "starting",
                    "unpaired" => "unpaired",
                    "pairing" => "pairing",
                    "connecting" => "connecting",
                    "connected" => "connected",
                    "disconnected" => "disconnected",
                    "logged_out" => "logged_out",
                    _ => "other",
                };
                match incoming {
                    "connected" => {
                        if connection.connected_since.is_none() {
                            connection.connected_since = Some(Instant::now());
                        }
                        connection.ever_connected = true;
                        connection.reconnecting = false;
                    }
                    "unpaired" | "logged_out" => {
                        connection.connected_since = None;
                        connection.reconnecting = false;
                        connection.ever_connected = false;
                    }
                    "starting" | "connecting" | "disconnected" if connection.reconnecting => {
                        data = json!({"state":"connecting", "reconnecting":true});
                        connection.connected_since = None;
                    }
                    _ => {
                        connection.connected_since = None;
                    }
                }
                Some(("wa://state", data))
            }
            "chat_upsert"
                if !locked
                    && data
                        .get("chat")
                        .and_then(|c| c.get("jid"))
                        .and_then(Value::as_str)
                        .is_some_and(valid_chat_jid) =>
            {
                Some(("wa://chat-upsert", data))
            }
            "chat_remove"
                if data
                    .get("jid")
                    .and_then(Value::as_str)
                    .is_some_and(valid_chat_jid) =>
            {
                Some(("wa://chat-remove", data))
            }
            "presence"
                if !locked
                    && data
                        .get("jid")
                        .and_then(Value::as_str)
                        .is_some_and(valid_chat_jid) =>
            {
                Some(("wa://presence", sanitize_presence(data)))
            }
            "call_incoming" if !locked => Some(("wa://call-incoming", data)),
            "call_ended" if !locked => Some(("wa://call-ended", data)),
            "call_log"
                if !locked
                    && data
                        .get("chat_jid")
                        .and_then(Value::as_str)
                        .is_some_and(valid_chat_jid) =>
            {
                Some(("wa://call-log", data))
            }
            "status_update" => Some(("wa://status-update", data)),
            "profile_update" => Some(("wa://profile-update", data)),
            "avatar_changed"
                if !locked
                    && data
                        .get("jid")
                        .and_then(Value::as_str)
                        .is_some_and(valid_chat_jid) =>
            {
                Some(("wa://avatar-changed", json!({"jid": data["jid"]})))
            }
            "media_progress" if !locked => Some(("wa://media-progress", data)),
            "media_retry" if !locked => Some(("wa://media-retry", data)),
            "message_upsert" if !locked => Some(("wa://message-upsert", data)),
            "reaction" if !locked => Some(("wa://reaction", data)),
            "chat_pinned"
                if !locked
                    && data
                        .get("chat_jid")
                        .and_then(Value::as_str)
                        .is_some_and(valid_chat_jid) =>
            {
                Some(("wa://chat-pinned", data))
            }
            "chat_cleared"
                if !locked
                    && data
                        .get("chat_jid")
                        .and_then(Value::as_str)
                        .is_some_and(valid_chat_jid)
                    && data
                        .get("before")
                        .and_then(Value::as_i64)
                        .is_some_and(|before| before > 0) =>
            {
                Some(("wa://chat-cleared", data))
            }
            "group_changed"
                if !locked
                    && data
                        .get("jid")
                        .and_then(Value::as_str)
                        .is_some_and(valid_chat_jid) =>
            {
                Some(("wa://group-changed", data))
            }
            "message_status" => Some(("wa://message-status", data)),
            "message_deleted" => Some(("wa://message-deleted", data)),
            "sync_progress" => Some(("wa://sync-progress", data)),
            "qr" if !locked => Some(("wa://qr", data)),
            "pair_code" if !locked => Some(("wa://pair-code", data)),
            _ => None,
        }
    }
}

/// Deja en `typing_by` solo personas válidas, con nombre acotado y lista corta.
fn sanitize_presence(mut data: Value) -> Value {
    const MAX_TYPISTS: usize = 20;
    const MAX_NAME_CHARS: usize = 200;
    let Some(object) = data.as_object_mut() else {
        return data;
    };
    let Some(raw) = object.remove("typing_by") else {
        return data;
    };
    let people = raw
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|person| {
            let jid = person
                .get("jid")?
                .as_str()
                .filter(|jid| valid_chat_jid(jid))?;
            let name = person.get("name")?.as_str()?;
            let name: String = name.chars().take(MAX_NAME_CHARS).collect();
            Some(serde_json::json!({ "jid": jid, "name": name }))
        })
        .take(MAX_TYPISTS)
        .collect();
    object.insert("typing_by".into(), Value::Array(people));
    data
}

#[cfg(test)]
#[path = "wa_bridge_presence_tests.rs"]
mod wa_bridge_presence_tests;

#[cfg(test)]
#[path = "wa_bridge_calls_tests.rs"]
mod wa_bridge_calls_tests;

#[cfg(test)]
#[path = "wa_bridge_state_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "wa_bridge_lock_tests.rs"]
mod wa_bridge_lock_tests;

#[cfg(test)]
#[path = "wa_bridge_chat_pinned_tests.rs"]
mod wa_bridge_chat_pinned_tests;

#[cfg(test)]
#[path = "wa_bridge_chat_cleared_tests.rs"]
mod wa_bridge_chat_cleared_tests;

#[cfg(test)]
#[path = "wa_bridge_group_tests.rs"]
mod wa_bridge_group_tests;

#[cfg(test)]
#[path = "wa_bridge_media_tests.rs"]
mod wa_bridge_media_tests;

#[cfg(test)]
#[path = "wa_bridge_attachment_tests.rs"]
mod wa_bridge_attachment_tests;

#[cfg(test)]
#[path = "wa_bridge_avatar_tests.rs"]
mod avatar_tests;

#[cfg(test)]
#[path = "wa_bridge_privacy_clear_tests.rs"]
mod privacy_clear_tests;
