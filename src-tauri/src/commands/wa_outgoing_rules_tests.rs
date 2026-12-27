// RUTA FINAL: src-tauri/src/commands/wa_outgoing_rules_tests.rs
// Al colocar: copiar sin el sufijo .txt. Contrato en .pipeline/logs/v160-t3g-pruebas.md
use super::*;

fn s(v: &[&str]) -> Vec<String> {
    v.iter().map(|x| x.to_string()).collect()
}

#[test]
fn poll_limits() {
    assert!(valid_poll("¿Cuándo?", &s(&["Hoy", "Mañana"])));
    let twelve: Vec<String> = (0..12).map(|i| i.to_string()).collect();
    assert!(valid_poll("q", &twelve));
    let thirteen: Vec<String> = (0..13).map(|i| i.to_string()).collect();
    for bad in [
        s(&["a"]),
        thirteen,
        s(&["a", " "]),
        s(&["Sí", "sí"]),
        s(&["a", " a "]),
    ] {
        assert!(!valid_poll("q", &bad), "{bad:?}");
    }
    assert!(!valid_poll("  ", &s(&["a", "b"])));
    assert!(!valid_poll(&"á".repeat(256), &s(&["a", "b"])));
    assert!(!valid_poll("q", &s(&["a", &"á".repeat(101)])));
}

#[test]
fn vote_indexes() {
    assert!(valid_vote(&[]));
    assert!(valid_vote(&[0, 11]));
    assert!(!valid_vote(&[12]));
    assert!(!valid_vote(&[1, 1]));
}

#[test]
fn location_range_and_maps_url() {
    assert!(valid_location(-90.0, 180.0, None));
    for (lat, lon) in [
        (90.1, 0.0),
        (0.0, -180.1),
        (f64::NAN, 0.0),
        (0.0, f64::INFINITY),
    ] {
        assert!(!valid_location(lat, lon, None));
        assert!(maps_url(lat, lon).is_none());
    }
    assert!(!valid_location(0.0, 0.0, Some(&"a".repeat(101))));
    assert_eq!(
        maps_url(19.4326, -99.1332).as_deref(),
        Some("https://www.google.com/maps/search/?api=1&query=19.4326%2C-99.1332")
    );
}

#[test]
fn contacts_and_sticker_ids() {
    assert!(valid_contact_jids(&s(&["1@s.whatsapp.net", "2@lid"])));
    let eleven: Vec<String> = (1..=11).map(|i| format!("{i}@s.whatsapp.net")).collect();
    for bad in [
        vec![],
        eleven,
        s(&["1@g.us"]),
        s(&["1@lid", "1@lid"]),
        s(&["1\nTEL:2@lid"]),
    ] {
        assert!(!valid_contact_jids(&bad), "{bad:?}");
    }
    assert!(valid_sticker_id(&"a1".repeat(32)));
    for bad in ["", "../x", &"A1".repeat(32), &"a".repeat(65)] {
        assert!(!valid_sticker_id(bad));
    }
}

#[test]
fn status_caption_and_audience() {
    assert!(valid_status_caption(None));
    assert!(valid_status_caption(Some(&"á".repeat(700))));
    assert!(!valid_status_caption(Some(&"á".repeat(701))));
    assert_eq!(
        status_audience_text("contacts", 0),
        "Lo verán tus contactos."
    );
    assert_eq!(
        status_audience_text("blacklist", 3),
        "Lo verán tus contactos, excepto 3."
    );
    assert_eq!(
        status_audience_text("whitelist", 1),
        "Solo lo verá 1 contacto."
    );
    assert_eq!(
        status_audience_text("whitelist", 5),
        "Solo lo verán 5 contactos."
    );
    assert_eq!(
        status_audience_text("otra cosa", 0),
        "Lo verán según la privacidad de estados de tu cuenta."
    );
}
