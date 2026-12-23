use super::sanitize_presence;
use serde_json::json;

#[test]
fn typing_by_keeps_only_valid_people() {
    let data = sanitize_presence(json!({
        "jid": "123@g.us",
        "typing": true,
        "typing_by": [
            { "jid": "34600000001@s.whatsapp.net", "name": "Ana", "extra": 1 },
            { "jid": "no-jid", "name": "x" },
            { "jid": "999@lid", "name": "n".repeat(500) },
        ],
    }));
    let people = data["typing_by"].as_array().map(Vec::len);
    assert_eq!(people, Some(2));
    assert_eq!(
        data["typing_by"][0],
        json!({ "jid": "34600000001@s.whatsapp.net", "name": "Ana" })
    );
    assert_eq!(
        data["typing_by"][1]["name"].as_str().map(str::len),
        Some(200)
    );
}

#[test]
fn presence_without_list_is_untouched() {
    let data = json!({ "jid": "34600000001@s.whatsapp.net", "typing": true });
    assert_eq!(sanitize_presence(data.clone()), data);
}
