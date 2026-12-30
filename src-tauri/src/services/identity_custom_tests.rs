use super::*;
use std::fs;

const PNG: &[u8] = include_bytes!("../../icons/128x128.png");

fn temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("kiub-identity-{name}-{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&dir).unwrap();
    dir
}

#[test]
fn switching_to_a_builtin_keeps_the_custom_image_and_it_can_be_chosen_again() {
    let dir = temp_dir("keep");
    let service = IdentityService::load(&dir);
    service.set_custom_icon(PNG).unwrap();
    let custom = service.icon_file().unwrap().unwrap();

    service.set_builtin_icon("voz").unwrap();
    let view = service.view();
    assert_eq!(view.icon, "voz");
    assert_eq!(view.custom_icon.as_deref(), Some(PNG));
    assert!(
        custom.exists(),
        "el PNG propio no se borra al probar otro icono"
    );
    assert_eq!(
        service.icon_file().unwrap().unwrap(),
        dir.join("icons/builtin-voz.png")
    );

    service.use_custom_icon().unwrap();
    let reloaded = IdentityService::load(&dir);
    assert_eq!(reloaded.view().icon, "custom");
    assert_eq!(reloaded.view().custom_icon.as_deref(), Some(PNG));
    assert_eq!(reloaded.icon_file().unwrap().unwrap(), custom);
}

#[test]
fn choosing_the_default_keeps_the_custom_image_until_restore() {
    let dir = temp_dir("default");
    let service = IdentityService::load(&dir);
    service.set_custom_icon(PNG).unwrap();
    let custom = service.icon_file().unwrap().unwrap();

    service.set_builtin_icon(DEFAULT_ICON).unwrap();
    let view = service.view();
    assert_eq!(view.icon, DEFAULT_ICON);
    assert_eq!(view.custom_icon.as_deref(), Some(PNG));
    assert!(service.icon_file().unwrap().is_none());
    assert!(custom.exists());

    service.reset().unwrap();
    let restored = IdentityService::load(&dir).view();
    assert_eq!(restored.icon, DEFAULT_ICON);
    assert!(restored.custom_icon.is_none());
    assert!(!restored.customized);
    assert!(
        !custom.exists(),
        "restaurar borra la imagen propia guardada"
    );
}

#[test]
fn using_custom_without_a_stored_image_fails() {
    let dir = temp_dir("missing");
    let service = IdentityService::load(&dir);
    assert!(service.use_custom_icon().is_err());
    service.set_custom_icon(PNG).unwrap();
    service.reset().unwrap();
    assert!(service.use_custom_icon().is_err());
}

#[test]
fn the_old_custom_preference_format_is_migrated() {
    let dir = temp_dir("legacy");
    let icons = dir.join("icons");
    fs::create_dir_all(&icons).unwrap();
    fs::write(icons.join("custom-abc123.png"), PNG).unwrap();
    fs::write(
        dir.join("identity.json"),
        r#"{"name":"KiubApp","icon":"custom:custom-abc123.png"}"#,
    )
    .unwrap();

    let service = IdentityService::load(&dir);
    let view = service.view();
    assert_eq!(view.icon, "custom");
    assert_eq!(view.custom_icon.as_deref(), Some(PNG));
    assert_eq!(
        service.icon_file().unwrap().unwrap(),
        icons.join("custom-abc123.png")
    );
}

#[test]
fn a_missing_custom_file_falls_back_but_a_builtin_can_still_be_used() {
    let dir = temp_dir("gone");
    fs::write(
        dir.join("identity.json"),
        r#"{"icon":"custom","custom":"custom-abc123.png"}"#,
    )
    .unwrap();
    let service = IdentityService::load(&dir);
    assert_eq!(service.view().icon, DEFAULT_ICON);
    assert!(service.icon_file().unwrap().is_none());

    fs::write(
        dir.join("identity.json"),
        r#"{"icon":"voz","custom":"__NO__"}"#,
    )
    .unwrap();
    let service = IdentityService::load(&dir);
    let view = service.view();
    assert_eq!(view.icon, "voz");
    assert!(view.custom_icon.is_none());
    assert!(service.icon_file().unwrap().is_some());
}
