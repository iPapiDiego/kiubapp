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

/// Sidecar response or event; payloads never enter logs.
#[derive(Deserialize)]
pub struct Message {
    pub v: u8,
    pub id: Option<String>,
    pub ok: Option<bool>,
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
