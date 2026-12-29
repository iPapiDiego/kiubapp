//! Reglas puras de notificaciones nativas, agrupación y contador de no leídos.
use serde_json::Value;
use std::collections::HashMap;

/// Ventana mínima entre notificaciones del mismo chat.
pub const RATE_LIMIT_MS: u64 = 3_000;
/// Silencio que cierra un resumen de ráfaga al reconectar.
pub const BURST_QUIET_MS: u64 = 700;
/// Duración máxima de una ráfaga antes de resumir lo acumulado.
pub const BURST_MAX_MS: u64 = 5_000;
/// Tope visible del contador en Dock, lanzador y bandeja.
pub const MAX_BADGE: u32 = 999;
/// Título genérico por defecto.
pub use crate::services::identity::app_name as generic_title;
/// Cuerpo genérico para un mensaje suelto.
pub const GENERIC_BODY: &str = "Mensaje nuevo";

/// Datos mínimos de un mensaje recibido por el puente.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Notice {
    pub chat_jid: String,
    pub chat_name: String,
    pub chat_kind: String,
    pub sender_name: String,
    pub from_me: bool,
    pub live: bool,
    pub muted: bool,
    pub archived: bool,
    pub edited: bool,
    pub kind: String,
    pub content: String,
}

fn text_field(value: &Value, key: &str) -> String {
    value
        .get(key)
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string()
}

impl Notice {
    /// Extrae los datos del evento `message_upsert`; ausentes equivalen a no notificable.
    pub fn from_event(data: &Value) -> Option<Self> {
        let message = data.get("message")?;
        let chat_jid = message.get("chat_jid")?.as_str()?.to_string();
        if chat_jid.is_empty() {
            return None;
        }
        let preview = text_field(data, "preview");
        let text = text_field(message, "text");
        let caption = text_field(message, "caption");
        let content = if !preview.trim().is_empty() {
            preview
        } else if !text.trim().is_empty() {
            text
        } else {
            caption
        };
        Some(Self {
            chat_jid,
            chat_name: text_field(data, "chat_name"),
            chat_kind: text_field(data, "chat_kind"),
            sender_name: text_field(message, "sender_name"),
            from_me: message
                .get("from_me")
                .and_then(Value::as_bool)
                .unwrap_or(false),
            live: data.get("live").and_then(Value::as_bool).unwrap_or(false),
            muted: data.get("muted").and_then(Value::as_bool).unwrap_or(false),
            archived: data
                .get("archived")
                .and_then(Value::as_bool)
                .unwrap_or(false),
            edited: message
                .get("edited")
                .and_then(Value::as_bool)
                .unwrap_or(false),
            kind: text_field(message, "kind"),
            content,
        })
    }
}

/// Contexto no sensible para decidir si corresponde un aviso.
pub struct NotifyContext<'a> {
    pub enabled: bool,
    pub active_chat: Option<&'a str>,
    pub window_focused: bool,
    pub locked: bool,
}

fn notifiable_chat(jid: &str, kind: &str) -> bool {
    let Some((_, domain)) = jid.rsplit_once('@') else {
        return false;
    };
    if !matches!(domain, "s.whatsapp.net" | "lid" | "g.us") {
        return false;
    }
    kind.is_empty() || matches!(kind, "direct" | "group")
}

/// Decide si un mensaje en vivo debe producir una notificación nativa.
pub fn should_notify(notice: &Notice, ctx: &NotifyContext<'_>) -> bool {
    if !ctx.enabled
        || !notice.live
        || notice.from_me
        || notice.edited
        || notice.muted
        || notice.archived
        || matches!(notice.kind.as_str(), "deleted" | "waiting" | "system")
    {
        return false;
    }
    if !notifiable_chat(&notice.chat_jid, &notice.chat_kind) {
        return false;
    }
    if !ctx.locked && ctx.window_focused && ctx.active_chat == Some(notice.chat_jid.as_str()) {
        return false;
    }
    true
}

/// Texto del aviso ya resuelto para el sistema operativo.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NotificationText {
    pub title: String,
    pub body: String,
}

#[derive(Clone, Copy)]
pub struct TextInput<'a> {
    pub show_content: bool,
    pub locked: bool,
    pub chat_name: &'a str,
    pub chat_kind: &'a str,
    pub sender_name: &'a str,
    pub content: &'a str,
    pub count: u32,
}

fn one_line(value: &str, limit: usize) -> String {
    let mut out = String::new();
    let mut pending_space = false;
    let mut chars = 0usize;
    for ch in value.chars() {
        if ch.is_control() || ch.is_whitespace() {
            if !out.is_empty() {
                pending_space = true;
            }
            continue;
        }
        if pending_space {
            if chars >= limit {
                break;
            }
            out.push(' ');
            chars += 1;
            pending_space = false;
        }
        if chars >= limit {
            break;
        }
        out.push(ch);
        chars += 1;
    }
    out
}

fn generic_body(count: u32) -> String {
    if count > 1 {
        format!("{count} mensajes nuevos")
    } else {
        GENERIC_BODY.to_string()
    }
}

/// Genera título y cuerpo según privacidad local; bloqueado siempre es genérico.
pub fn notification_text(input: &TextInput<'_>) -> NotificationText {
    let generic = NotificationText {
        title: generic_title(),
        body: generic_body(input.count),
    };
    if input.locked || !input.show_content {
        return generic;
    }
    let chat_name = one_line(input.chat_name, 80);
    let title = if chat_name.is_empty() {
        generic_title()
    } else {
        chat_name
    };
    let content = one_line(input.content, 160);
    if content.is_empty() {
        return NotificationText {
            title,
            body: generic.body,
        };
    }
    let sender = one_line(input.sender_name, 80);
    let detail = if input.chat_kind == "group" && !sender.is_empty() {
        format!("{sender}: {content}")
    } else {
        content
    };
    let body = if input.count > 1 {
        format!("{} mensajes nuevos · {detail}", input.count)
    } else {
        detail
    };
    NotificationText { title, body }
}

/// Resumen de una ráfaga al reconectar, siempre sin contenido.
pub fn summary_text(count: u32) -> NotificationText {
    NotificationText {
        title: generic_title(),
        body: generic_body(count),
    }
}

/// Contador visible para Dock/lanzador y tooltip de la bandeja.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UnreadDisplay {
    pub badge: Option<i64>,
    pub tooltip: String,
}

pub fn unread_display(count: u32) -> UnreadDisplay {
    let shown = count.min(MAX_BADGE);
    UnreadDisplay {
        badge: (shown > 0).then(|| i64::from(shown)),
        tooltip: if shown == 0 {
            generic_title()
        } else {
            format!("{} · {shown} sin leer", generic_title())
        },
    }
}

/// Lee el evento `unread` del sidecar con límite seguro.
pub fn parse_unread_event(data: &Value) -> Option<u32> {
    let count = data.get("count")?.as_u64()?;
    Some(count.min(u64::from(u32::MAX)) as u32)
}

/// Entrega lista para mostrar al sistema.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Delivery {
    Chat { notice: Notice, count: u32 },
    Burst { count: u32 },
}

struct ChatBucket {
    last_at_ms: Option<u64>,
    pending: u32,
    last_notice: Notice,
}

struct Burst {
    quiet_until_ms: u64,
    max_until_ms: u64,
    total: u32,
}

/// Agrupa avisos por chat con límite de 3 s y resume ráfagas de reconexión.
#[derive(Default)]
pub struct Grouping {
    chats: HashMap<String, ChatBucket>,
    burst: Option<Burst>,
}

impl Grouping {
    pub fn reset(&mut self) {
        self.chats.clear();
        self.burst = None;
    }

    /// Inicia el resumen de ráfaga tras una reconexión.
    pub fn on_reconnected(&mut self, now_ms: u64) {
        self.chats.clear();
        self.burst = Some(Burst {
            quiet_until_ms: now_ms.saturating_add(BURST_QUIET_MS),
            max_until_ms: now_ms.saturating_add(BURST_MAX_MS),
            total: 0,
        });
    }

    /// Registra un aviso elegible y devuelve las entregas inmediatas, si las hay.
    pub fn push(&mut self, now_ms: u64, notice: Notice) -> Vec<Delivery> {
        if self
            .burst
            .as_ref()
            .is_some_and(|burst| burst.total == 0 && now_ms >= burst.max_until_ms)
        {
            self.burst = None;
        }
        if let Some(burst) = self.burst.as_mut() {
            burst.total = burst.total.saturating_add(1);
            burst.quiet_until_ms = now_ms
                .saturating_add(BURST_QUIET_MS)
                .min(burst.max_until_ms);
            return Vec::new();
        }
        let jid = notice.chat_jid.clone();
        let bucket = self.chats.entry(jid).or_insert_with(|| ChatBucket {
            last_at_ms: None,
            pending: 0,
            last_notice: notice.clone(),
        });
        match bucket.last_at_ms {
            Some(last) if now_ms < last.saturating_add(RATE_LIMIT_MS) => {
                bucket.pending = bucket.pending.saturating_add(1);
                bucket.last_notice = notice;
                Vec::new()
            }
            _ => {
                let count = bucket.pending.saturating_add(1);
                bucket.last_at_ms = Some(now_ms);
                bucket.pending = 0;
                bucket.last_notice = notice.clone();
                vec![Delivery::Chat { notice, count }]
            }
        }
    }

    /// Devuelve las entregas cuyo plazo ya venció.
    pub fn flush(&mut self, now_ms: u64) -> Vec<Delivery> {
        let mut out = Vec::new();
        if let Some(burst) = self.burst.as_ref() {
            if burst.total > 0 {
                if now_ms >= burst.quiet_until_ms || now_ms >= burst.max_until_ms {
                    let count = burst.total;
                    self.burst = None;
                    out.push(Delivery::Burst { count });
                }
            } else if now_ms >= burst.max_until_ms {
                self.burst = None;
            }
            return out;
        }
        let mut due: Vec<(u64, String)> = self
            .chats
            .iter()
            .filter_map(|(jid, bucket)| {
                if bucket.pending > 0 {
                    let last = bucket.last_at_ms?;
                    let at = last.saturating_add(RATE_LIMIT_MS);
                    (now_ms >= at).then(|| (at, jid.clone()))
                } else {
                    None
                }
            })
            .collect();
        due.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.cmp(&b.1)));
        for (_, jid) in due {
            if let Some(bucket) = self.chats.get_mut(&jid) {
                let count = bucket.pending;
                bucket.pending = 0;
                bucket.last_at_ms = Some(now_ms);
                out.push(Delivery::Chat {
                    notice: bucket.last_notice.clone(),
                    count,
                });
            }
        }
        out
    }

    /// Próximo instante en milisegundos en que habría que vaciar avisos pendientes.
    pub fn next_due_ms(&self) -> Option<u64> {
        if let Some(burst) = self.burst.as_ref() {
            if burst.total > 0 {
                return Some(burst.quiet_until_ms.min(burst.max_until_ms));
            }
            return Some(burst.max_until_ms);
        }
        let mut next = None;
        for bucket in self.chats.values() {
            if bucket.pending > 0 {
                if let Some(last) = bucket.last_at_ms {
                    let due = last.saturating_add(RATE_LIMIT_MS);
                    next = Some(next.map_or(due, |value: u64| value.min(due)));
                }
            }
        }
        next
    }
}

#[cfg(test)]
#[path = "notifications_rules_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "notifications_kinds_tests.rs"]
mod kinds_tests;
