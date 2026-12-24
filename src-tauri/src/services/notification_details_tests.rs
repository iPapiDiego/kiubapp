//! Migración, validación y vuelta atrás de los ajustes por tipo.
use super::*;

fn dir() -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("wa-details-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

#[test]
fn upgrading_adds_no_new_notices_and_new_installs_get_reactions() {
    let dir = dir();
    let upgraded = load(&dir.join("a.json"), true);
    assert!(!upgraded.reactions.enabled && !upgraded.statuses.enabled);
    assert!(upgraded.direct.enabled && upgraded.groups.enabled && upgraded.calls.enabled);
    assert!(upgraded.update.enabled && upgraded.missed.sound == "none");
    // La decisión queda escrita.
    assert_eq!(load(&dir.join("a.json"), false), upgraded);
    let fresh = load(&dir.join("b.json"), false);
    assert!(fresh.reactions.enabled && !fresh.statuses.enabled);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn the_old_preferences_file_keeps_its_shape_for_downgrades() {
    let legacy =
        serde_json::to_value(crate::services::notifications::NotificationPreferences::default())
            .unwrap();
    let keys: Vec<&String> = legacy.as_object().unwrap().keys().collect();
    assert_eq!(keys, ["enabled", "showContent", "sound"]);
}

#[test]
fn unknown_fields_are_ignored_and_bad_values_fall_back() {
    let dir = dir();
    let path = dir.join("d.json");
    std::fs::write(
        &path,
        br#"{"future":1,"direct":{"enabled":false,"sound":"system:../x"},
            "chatSounds":{"no":"none","34600000001@s.whatsapp.net":"none"},
            "dndSchedule":{"from":2000,"to":1}}"#,
    )
    .unwrap();
    let details = load(&path, false);
    assert!(!details.direct.enabled);
    assert_eq!(details.direct.sound, "default");
    assert_eq!(details.chat_sounds.len(), 1);
    assert_eq!(details.dnd_schedule, None);
    assert_eq!(
        details.sound_for(Kind::Direct, Some("34600000001@s.whatsapp.net")),
        "none"
    );
    assert_eq!(
        details.sound_for(Kind::Calls, Some("34600000001@s.whatsapp.net")),
        "default"
    );
    std::fs::remove_dir_all(dir).unwrap();
}
