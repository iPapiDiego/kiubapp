//! Datos de aviso que no son un mensaje: menciones, fotos, reacciones y estados.

use crate::services::notifications_rules::{generic_title, NotificationText};
use crate::services::wa_protocol::valid_chat_jid;
use serde_json::Value;

fn text(data: &Value, key: &str, limit: usize) -> String {
    data.get(key)
        .and_then(Value::as_str)
        .unwrap_or("")
        .chars()
        .filter(|c| !c.is_control())
        .take(limit)
        .collect()
}

fn flag(data: &Value, key: &str) -> bool {
    data.get(key).and_then(Value::as_bool).unwrap_or(false)
}

/// Clave de una miniatura cacheada: 64 dígitos hexadecimales, nada de rutas.
fn avatar_key(data: &Value, key: &str) -> Option<String> {
    let value = data.get(key)?.as_str()?;
    (value.len() == 64 && value.bytes().all(|b| b.is_ascii_hexdigit())).then(|| value.to_string())
}

/// Lo que acompaña a `message_upsert` en vivo además del mensaje.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct MessageExtras {
    pub addressed_to_me: bool,
    /// Foto de quien escribe y, si falta, la del chat.
    pub avatars: Vec<String>,
}

impl MessageExtras {
    pub fn from_event(data: &Value) -> Self {
        Self {
            addressed_to_me: flag(data, "mentions_me") || flag(data, "replies_me"),
            avatars: ["sender_avatar", "chat_avatar"]
                .iter()
                .filter_map(|key| avatar_key(data, key))
                .collect(),
        }
    }
}

/// Reacción de otra persona a un mensaje mío.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ReactionNotice {
    pub chat_jid: String,
    pub chat_name: String,
    pub sender_name: String,
    pub emoji: String,
    pub muted: bool,
    pub archived: bool,
    pub avatars: Vec<String>,
}

impl ReactionNotice {
    pub fn from_event(data: &Value) -> Option<Self> {
        let chat_jid = text(data, "chat_jid", 128);
        let emoji = text(data, "emoji", 8);
        (valid_chat_jid(&chat_jid) && !emoji.is_empty()).then(|| Self {
            chat_jid,
            chat_name: text(data, "chat_name", 80),
            sender_name: text(data, "sender_name", 80),
            emoji,
            muted: flag(data, "muted"),
            archived: flag(data, "archived"),
            avatars: MessageExtras::from_event(data).avatars,
        })
    }

    pub fn text(&self, private: bool) -> NotificationText {
        if private || self.chat_name.is_empty() {
            return NotificationText {
                title: generic_title(),
                body: "Reacción nueva".into(),
            };
        }
        let who = if self.sender_name.is_empty() {
            &self.chat_name
        } else {
            &self.sender_name
        };
        NotificationText {
            title: self.chat_name.clone(),
            body: format!("{who} reaccionó {} a tu mensaje", self.emoji),
        }
    }
}

/// Estado nuevo de un contacto.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StatusNotice {
    pub sender_name: String,
    pub avatars: Vec<String>,
}

impl StatusNotice {
    pub fn from_event(data: &Value) -> Option<Self> {
        valid_chat_jid(&text(data, "sender_jid", 128)).then(|| Self {
            sender_name: text(data, "sender_name", 80),
            avatars: MessageExtras::from_event(data).avatars,
        })
    }

    pub fn text(&self, private: bool) -> NotificationText {
        if private || self.sender_name.is_empty() {
            return NotificationText {
                title: generic_title(),
                body: "Estado nuevo".into(),
            };
        }
        NotificationText {
            title: self.sender_name.clone(),
            body: "Publicó un estado nuevo".into(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn private_texts_carry_no_name_and_keys_cannot_be_paths() {
        let data = json!({"chat_jid":"34600000001@s.whatsapp.net","chat_name":"Ana","sender_name":"Ana",
            "emoji":"👍","chat_avatar":"../secreto","sender_avatar":"a".repeat(64),"mentions_me":true});
        let reaction = ReactionNotice::from_event(&data).unwrap();
        assert_eq!(reaction.avatars, ["a".repeat(64)]);
        assert!(!reaction.text(true).body.contains('👍'));
        assert_eq!(reaction.text(false).title, "Ana");
        assert!(MessageExtras::from_event(&data).addressed_to_me);
        assert!(StatusNotice::from_event(&json!({"sender_jid":"x"})).is_none());
    }
}
