//! Versioned NDJSON messages exchanged with the WhatsApp sidecar.
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Maximum size of a protocol line, excluding its line ending.
pub const MAX_LINE: usize = 1024 * 1024;

/// Request sent to the sidecar.
#[derive(Serialize)]
pub struct Request<'a> {
    pub v: u8,
    pub id: &'a str,
    pub cmd: &'a str,
    pub args: Value,
}

/// Validated request parameters for paginated chat lists.
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ChatsListParams {
    pub filter: ChatFilter,
    pub archived: bool,
    pub query: String,
    pub limit: u16,
    pub cursor: Option<String>,
}

/// Supported chat list filters.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ChatFilter {
    All,
    Unread,
    Favorites,
    Groups,
    Channels,
    Communities,
}

impl ChatsListParams {
    /// Bounds untrusted IPC input before it is sent to the sidecar.
    pub fn valid(&self) -> bool {
        self.query.chars().count() <= 100
            && (1..=500).contains(&self.limit)
            && self
                .cursor
                .as_ref()
                .is_none_or(|cursor| cursor.len() <= 2048)
    }
}

/// Arguments of `discard_failed`: removes the row of an own message in `failed` state.
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DiscardFailedParams {
    pub chat_jid: String,
    pub client_id: String,
}

impl DiscardFailedParams {
    /// Bounds untrusted IPC input before it is sent to the sidecar.
    pub fn valid(&self) -> bool {
        valid_writable_chat_jid(&self.chat_jid)
            && uuid::Uuid::parse_str(&self.client_id)
                .is_ok_and(|id| id.to_string() == self.client_id)
    }
}

fn valid_chat_jid_with(jid: &str, writable: bool) -> bool {
    let Some((user, domain)) = jid.split_once('@') else {
        return false;
    };
    if user.is_empty() || user.len() > 128 {
        return false;
    }
    match domain {
        "s.whatsapp.net" | "lid" => user.bytes().all(|c| c.is_ascii_digit()),
        "g.us" => {
            let mut parts = user.split('-');
            parts
                .next()
                .is_some_and(|p| !p.is_empty() && p.bytes().all(|c| c.is_ascii_digit()))
                && parts.all(|p| !p.is_empty() && p.bytes().all(|c| c.is_ascii_digit()))
                && user.bytes().filter(|c| *c == b'-').count() <= 1
        }
        "newsletter" | "broadcast" => !writable && user.bytes().all(|c| c.is_ascii_digit()),
        _ => false,
    }
}

/// Accepts direct, LID, group, channel and broadcast identifiers for read commands.
pub fn valid_chat_jid(jid: &str) -> bool {
    valid_chat_jid_with(jid, false)
}

/// Writes remain limited to direct, LID and group chats.
pub fn valid_writable_chat_jid(jid: &str) -> bool {
    valid_chat_jid_with(jid, true)
}

/// Sidecar response or event; payloads never enter logs.
#[derive(Deserialize)]
pub struct Message {
    pub v: u8,
    pub id: Option<String>,
    pub ok: Option<bool>,
    #[serde(default)]
    pub error: Value,
    pub event: Option<String>,
    #[serde(default)]
    pub data: Value,
}

/// Reject oversized, malformed or incompatible messages.
pub fn parse(line: &[u8]) -> Option<Message> {
    if line.len() > MAX_LINE {
        return None;
    }
    let message: Message = serde_json::from_slice(line).ok()?;
    (message.v == 1).then_some(message)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn validates_chat_filters_pagination_and_query() {
        let valid = json!({"filter":"all", "archived":false, "query":"", "limit":1, "cursor":null});
        for filter in ["all", "unread", "favorites", "groups"] {
            let mut input = valid.clone();
            input["filter"] = json!(filter);
            assert!(serde_json::from_value::<ChatsListParams>(input)
                .unwrap()
                .valid());
        }
        let mut input = valid.clone();
        input["filter"] = json!("other");
        assert!(serde_json::from_value::<ChatsListParams>(input).is_err());
        for limit in [0, 501] {
            let mut input = valid.clone();
            input["limit"] = json!(limit);
            assert!(!serde_json::from_value::<ChatsListParams>(input)
                .unwrap()
                .valid());
        }
        let mut maximum = valid.clone();
        maximum["limit"] = json!(500);
        assert!(serde_json::from_value::<ChatsListParams>(maximum)
            .unwrap()
            .valid());
        let mut input = valid.clone();
        input["limit"] = json!(200);
        input["query"] = json!("é".repeat(100));
        input["cursor"] = json!("a".repeat(2048));
        assert!(serde_json::from_value::<ChatsListParams>(input.clone())
            .unwrap()
            .valid());
        input["query"] = json!("é".repeat(101));
        assert!(!serde_json::from_value::<ChatsListParams>(input)
            .unwrap()
            .valid());
        let mut input = valid;
        input["cursor"] = json!("a".repeat(2049));
        assert!(!serde_json::from_value::<ChatsListParams>(input)
            .unwrap()
            .valid());
    }

    #[test]
    fn validates_chat_identifiers() {
        for jid in ["123@s.whatsapp.net", "123@lid", "123@g.us", "123-456@g.us"] {
            assert!(valid_chat_jid(jid));
        }
        for jid in [
            "@g.us",
            "a@s.whatsapp.net",
            "a@lid",
            "123:1@s.whatsapp.net",
            "123@@g.us",
            "123-@g.us",
            "-123@g.us",
            "123--4@g.us",
            "123@elsewhere",
        ] {
            assert!(!valid_chat_jid(jid));
        }
    }

    #[test]
    fn channels_and_broadcasts_are_read_only() {
        for jid in ["123@newsletter", "123@broadcast", "51912942303@broadcast"] {
            assert!(valid_chat_jid(jid));
            assert!(!valid_writable_chat_jid(jid));
        }
        for jid in [
            "status@broadcast",
            "abc@newsletter",
            "abc@broadcast",
            "123:1@newsletter",
            "123@newsletter.evil",
        ] {
            assert!(!valid_chat_jid(jid));
            assert!(!valid_writable_chat_jid(jid));
        }
        for jid in ["123@s.whatsapp.net", "123@lid", "123@g.us", "123-456@g.us"] {
            assert!(valid_writable_chat_jid(jid));
        }
    }

    #[test]
    fn validates_discard_failed() {
        let id = "a4d278af-4338-4c13-9861-8902f7d0f40e";
        let params = |jid: &str, id: &str| DiscardFailedParams {
            chat_jid: jid.into(),
            client_id: id.into(),
        };
        assert!(params("123@s.whatsapp.net", id).valid());
        assert!(!params("123@newsletter", id).valid());
        assert!(!params("123@s.whatsapp.net", "no").valid());
    }

    #[test]
    fn serializes_request() {
        let request = Request {
            v: 1,
            id: "id",
            cmd: "status",
            args: json!({}),
        };
        assert_eq!(
            serde_json::to_value(request).unwrap(),
            json!({"v":1,"id":"id","cmd":"status","args":{}})
        );
    }
    #[test]
    fn parses_and_rejects_invalid_lines() {
        assert_eq!(
            parse(br#"{"v":1,"event":"state","data":{"state":"connected"}}"#)
                .unwrap()
                .event
                .as_deref(),
            Some("state")
        );
        assert!(parse(br#"{"v":2,"event":"state"}"#).is_none());
        assert!(parse(&vec![b' '; MAX_LINE + 1]).is_none());
        assert!(parse(b"invalid").is_none());
    }
}
