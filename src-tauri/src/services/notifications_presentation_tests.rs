//! Pruebas del modo presentación en avisos: persistencia, carga, estado por Shared y fallos de disco.
use super::*;
use crate::services::notification_state::content_hidden;
use crate::services::notifications_calls::{call_text, missed_text, CallContext, CallNotice};
use crate::services::notifications_rules::{generic_title, notification_text, TextInput};
use std::sync::mpsc;

fn temp_dir() -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "whatsapp-presentation-test-{}",
        uuid::Uuid::new_v4()
    ));
    fs::create_dir_all(&dir).unwrap();
    dir
}

fn shared(dir: &std::path::Path) -> Arc<Shared> {
    Arc::new(Shared {
        prefs: Mutex::new(NotificationPreferences::default()),
        details: Mutex::default(),
        active_chat: Mutex::new(None),
        focused: AtomicBool::new(false),
        library: SoundLibrary::new(dir),
        data_dir: dir.to_path_buf(),
        ringer: Player::default(),
        effects: Player::default(),
        presentation: AtomicBool::new(false),
    })
}

fn service(dir: &std::path::Path) -> (NotificationService, mpsc::Receiver<Signal>) {
    let (tx, rx) = mpsc::channel();
    let service = NotificationService {
        shared: shared(dir),
        path: dir.join("notifications.json"),
        details_path: dir.join("notification-details.json"),
        tx: Mutex::new(tx),
        presentation_lock: Mutex::new(()),
        presentation_sequence: std::sync::atomic::AtomicU64::new(0),
        presentation_applied: std::sync::atomic::AtomicU64::new(0),
    };
    (service, rx)
}

#[test]
fn presentacion_se_guarda_privada_y_ilegible_es_privada() {
    let dir = temp_dir();
    let path = dir.join("presentation.json");
    assert!(!load_presentation(&path));
    save_presentation(&path, true).unwrap();
    assert!(load_presentation(&path));
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(
            fs::metadata(&path).unwrap().permissions().mode() & 0o777,
            0o600
        );
    }
    fs::write(&path, br#"{"active":false}"#).unwrap();
    assert!(!load_presentation(&path));
    fs::write(&path, b"no es json").unwrap();
    assert!(load_presentation(&path));
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn presentacion_fuerza_texto_generico_y_se_persiste_en_el_servicio() {
    let dir = temp_dir();
    let (service, _rx) = service(&dir);
    assert!(service.set_presentation(true).unwrap());
    assert!(service.presentation());
    assert!(service.shared().presentation());
    let pending = service.shared().presentation();
    assert!(content_hidden(true, false, pending));
    assert!(!content_hidden(true, false, false));
    assert!(content_hidden(false, false, false));
    assert!(content_hidden(true, true, false));

    let message = notification_text(&TextInput {
        show_content: !pending,
        locked: pending,
        chat_name: "Ana",
        chat_kind: "direct",
        sender_name: "Ana",
        content: "hola",
        count: 1,
    });
    assert_eq!(message.title, generic_title());
    assert_eq!(message.body, "Mensaje nuevo");
    assert!(!message.body.contains("hola"));

    let reaction = crate::services::notification_events::ReactionNotice {
        chat_jid: "34600000001@s.whatsapp.net".into(),
        chat_name: "Ana".into(),
        sender_name: "Ana".into(),
        emoji: "👍".into(),
        muted: false,
        archived: false,
        avatars: Vec::new(),
    }
    .text(content_hidden(true, false, pending));
    assert_eq!(reaction.title, generic_title());
    assert_eq!(reaction.body, "Reacción nueva");

    let status = crate::services::notification_events::StatusNotice {
        sender_name: "Ana".into(),
        avatars: Vec::new(),
    }
    .text(content_hidden(true, false, pending));
    assert_eq!(status.title, generic_title());
    assert_eq!(status.body, "Estado nuevo");

    let call = CallNotice {
        call_id: "abc".into(),
        chat_jid: "34600000001@s.whatsapp.net".into(),
        name: "Ana".into(),
        video: false,
        muted: false,
    };
    let ctx = CallContext {
        enabled: true,
        show_content: !pending,
        locked: false,
        window_focused: false,
    };
    let incoming = call_text(&call, &ctx).unwrap();
    assert_eq!(incoming.title, generic_title());
    assert!(!incoming.body.contains("Ana"));
    let missed = missed_text(&call, &ctx).unwrap();
    assert_eq!(missed.title, generic_title());
    assert_eq!(missed.body, "Llamada perdida");

    assert!(load_presentation(&dir.join("presentation.json")));
    assert!(!service.set_presentation(false).unwrap());
    assert!(!service.presentation());
    assert!(!service.shared().presentation());
    assert!(!load_presentation(&dir.join("presentation.json")));
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn el_modo_presentacion_vive_en_cada_shared_y_no_se_mezcla_entre_pruebas() {
    let dir_a = temp_dir();
    let dir_b = temp_dir();
    let (a, _rx_a) = service(&dir_a);
    let (b, _rx_b) = service(&dir_b);
    assert!(a.set_presentation(true).unwrap());
    assert!(a.shared().presentation());
    // Otra instancia (otra prueba o servicio) no hereda el estado global.
    assert!(!b.shared().presentation());
    assert!(!b.presentation());
    assert!(!load_presentation(&dir_b.join("presentation.json")));
    assert!(!b.set_presentation(false).unwrap());
    assert!(!b.shared().presentation());
    fs::remove_dir_all(dir_a).unwrap();
    fs::remove_dir_all(dir_b).unwrap();
}

#[test]
fn al_activar_si_falla_el_disco_sigue_activo_y_retira_avisos() {
    let dir = temp_dir();
    let (service, rx) = service(&dir);
    // Un directorio en el destino hace fallar el rename (disco no escribible).
    let destination = dir.join("presentation.json");
    fs::create_dir(&destination).unwrap();
    let result = service.set_presentation(true);
    assert!(result.is_err());
    // Ganó lo privado en memoria aunque el disco fallara, y se retiraron avisos.
    assert!(service.shared().presentation());
    assert!(service.presentation());
    assert!(matches!(rx.try_recv(), Ok(Signal::Retract)));
    assert!(!dir.join("presentation.tmp").exists());
    assert!(load_presentation(&destination));
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn al_apagar_si_falla_el_disco_sigue_activo() {
    let dir = temp_dir();
    let (service, _rx) = service(&dir);
    assert!(service.set_presentation(true).unwrap());
    // Se estropea el destino para que el apagado no pueda guardar.
    let destination = dir.join("presentation.json");
    fs::remove_file(&destination).unwrap();
    fs::create_dir(&destination).unwrap();
    let result = service.set_presentation(false);
    assert!(result.is_err());
    assert!(service.shared().presentation());
    assert!(service.presentation());
    assert!(load_presentation(&destination));
    assert!(!dir.join("presentation.tmp").exists());
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn si_falla_el_rename_no_queda_tmp_suelto() {
    let dir = temp_dir();
    let path = dir.join("presentation.json");
    // Un directorio en el destino hace fallar el rename del archivo temporal.
    fs::create_dir(&path).unwrap();
    assert!(save_presentation(&path, true).is_err());
    assert!(!dir.join("presentation.tmp").exists());
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn una_orden_vieja_de_apagado_no_gana_a_la_reactivacion() {
    let dir = temp_dir();
    let (service, _rx) = service(&dir);
    assert!(service.set_presentation_ordered(true, 1).unwrap());
    // Tras vencer el apagado, la interfaz rearma true con revisión mayor.
    assert!(service.set_presentation_ordered(true, 3).unwrap());
    // El apagado viejo (revisión 2) se ejecuta tarde y debe descartarse.
    assert!(service.set_presentation_ordered(false, 2).unwrap());
    assert!(service.presentation());
    assert!(service.shared().presentation());
    assert!(load_presentation(&dir.join("presentation.json")));
    // Una orden nueva sí apaga, y una reactivación vieja no lo resucita.
    assert!(!service.set_presentation_ordered(false, 4).unwrap());
    assert!(!service.presentation());
    assert!(!service.set_presentation_ordered(true, 3).unwrap());
    assert!(!service.presentation());
    assert!(!load_presentation(&dir.join("presentation.json")));
    fs::remove_dir_all(dir).unwrap();
}
