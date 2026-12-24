use super::*;
use std::fs;

fn temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("kiub-identity-{name}-{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&dir).unwrap();
    dir
}

const PNG: &[u8] = include_bytes!("../../icons/128x128.png");

#[test]
fn a_new_install_is_called_kiubapp_and_stays_that_way() {
    let dir = temp_dir("new");
    assert_eq!(IdentityService::load(&dir).view().name, "KiubApp");
    // Los archivos que la propia app crea después no la convierten en una antigua.
    fs::create_dir_all(dir.join("wa")).unwrap();
    assert_eq!(IdentityService::load(&dir).view().name, "KiubApp");
}

#[test]
fn an_install_with_earlier_data_keeps_the_old_name_as_custom() {
    for mark in [
        "wa",
        "lock-preferences.json",
        "notifications.json",
        "updater.json",
    ] {
        let dir = temp_dir("legacy");
        fs::write(dir.join(mark), "{}").unwrap();
        let view = IdentityService::load(&dir).view();
        assert_eq!(view.name, "WhatsApp", "{mark}");
        assert!(view.customized);
        assert_eq!(view.icon, "k-globo");
    }
}

#[test]
fn names_are_trimmed_and_bounded_without_controls() {
    assert_eq!(validate_name("  Mi chat  ").unwrap(), "Mi chat");
    assert_eq!(validate_name(&"ñ".repeat(30)).unwrap().chars().count(), 30);
    for bad in [
        "",
        "   ",
        "a\nb",
        "a\u{0}",
        "a\u{202e}b",
        "a\u{2028}b",
        &"x".repeat(31),
    ] {
        assert!(validate_name(bad).is_err(), "{bad:?}");
    }
}

#[test]
fn a_custom_icon_is_copied_with_a_generated_name_and_replaced() {
    let dir = temp_dir("icon");
    let service = IdentityService::load(&dir);
    service.set_custom_icon(PNG).unwrap();
    let first = service.icon_file().unwrap().unwrap();
    assert!(first.starts_with(dir.join("icons")));
    assert_eq!(fs::read(&first).unwrap(), PNG);
    assert_eq!(service.view().icon, "custom");
    service.set_custom_icon(PNG).unwrap();
    assert!(!first.exists(), "no quedan copias anteriores");
    let reloaded = IdentityService::load(&dir);
    assert_eq!(reloaded.view().custom_icon.as_deref(), Some(PNG));
}

#[test]
fn only_reasonable_png_images_are_accepted() {
    let mut huge = PNG.to_vec();
    huge[16..20].copy_from_slice(&5000u32.to_be_bytes());
    let mut heavy = PNG.to_vec();
    heavy.resize(MAX_ICON_BYTES + 1, 0);
    for bad in [&b"GIF89a"[..], &PNG[..20], &huge, &heavy, &[0u8; 64]] {
        assert!(validate_png(bad).is_err());
    }
    assert!(validate_png(PNG).is_ok());
}

#[test]
fn builtin_icons_and_restore() {
    let dir = temp_dir("builtin");
    fs::write(dir.join("updater.json"), "{}").unwrap();
    let service = IdentityService::load(&dir);
    assert!(
        service.icon_file().unwrap().is_none(),
        "el original no toca nada"
    );
    assert!(service.set_builtin_icon("../x").is_err());
    service.set_builtin_icon("voz").unwrap();
    assert!(service.icon_file().unwrap().unwrap().exists());
    service.reset().unwrap();
    let view = IdentityService::load(&dir).view();
    assert_eq!(
        (view.name.as_str(), view.icon.as_str()),
        ("KiubApp", "k-globo")
    );
    assert!(!view.customized);
}

#[test]
fn a_damaged_file_or_a_path_as_icon_falls_back_to_the_original() {
    let dir = temp_dir("damaged");
    fs::write(dir.join("identity.json"), "no es json").unwrap();
    assert_eq!(IdentityService::load(&dir).view().name, "KiubApp");
    fs::write(
        dir.join("identity.json"),
        r#"{"name":"a\nb","icon":{"kind":"custom","id":"../../etc/passwd"}}"#,
    )
    .unwrap();
    let service = IdentityService::load(&dir);
    assert_eq!(service.view().name, "KiubApp");
    assert!(service.icon_file().unwrap().is_none());
}
