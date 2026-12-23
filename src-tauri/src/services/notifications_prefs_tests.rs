//! Pruebas de validación y persistencia privada de preferencias de notificaciones.
use super::*;
use serde_json::json;

fn ruta() -> PathBuf {
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let next = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let unique = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    std::env::temp_dir()
        .join(format!(
            "whatsapp-notifications-test-{}-{unique}-{next}",
            std::process::id()
        ))
        .join("notifications.json")
}

#[test]
fn preferencias_privadas_por_defecto_y_roundtrip() {
    let defaults = NotificationPreferences::default();
    assert!(!defaults.enabled);
    assert!(!defaults.show_content);
    assert!(defaults.sound);
    let path = ruta();
    assert_eq!(load_preferences(&path), defaults);
    let next = NotificationPreferences {
        enabled: true,
        show_content: true,
        sound: false,
    };
    save_preferences(&path, &next).unwrap();
    assert_eq!(load_preferences(&path), next);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(
            fs::metadata(&path).unwrap().permissions().mode() & 0o777,
            0o600
        );
        assert_eq!(
            fs::metadata(path.parent().unwrap())
                .unwrap()
                .permissions()
                .mode()
                & 0o777,
            0o700
        );
    }
    fs::remove_dir_all(path.parent().unwrap()).unwrap();
}

#[test]
fn archivo_invalido_o_entrada_desconocida_usan_opciones_seguras() {
    let path = ruta();
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(
        &path,
        br#"{"enabled":true,"showContent":true,"sound":false,"extra":1}"#,
    )
    .unwrap();
    assert_eq!(load_preferences(&path), NotificationPreferences::default());
    fs::write(&path, b"no es json").unwrap();
    assert_eq!(load_preferences(&path), NotificationPreferences::default());
    fs::remove_dir_all(path.parent().unwrap()).unwrap();
    assert!(serde_json::from_value::<NotificationPreferences>(
        json!({"enabled":true,"showContent":false,"sound":true})
    )
    .is_ok());
    assert!(serde_json::from_value::<NotificationPreferences>(
        json!({"enabled":true,"showContent":false,"sound":true,"extra":true})
    )
    .is_err());
    assert!(serde_json::from_value::<NotificationPreferences>(
        json!({"enabled":"sí","showContent":false,"sound":true})
    )
    .is_err());
    assert!(serde_json::from_value::<NotificationPreferences>(json!({"enabled":true})).is_err());
}
