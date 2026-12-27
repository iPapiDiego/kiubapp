//! Retirada de avisos ya entregados al bloquear, cerrar sesión u ocultar el contenido, y
//! respuesta rechazada por estar la app bloqueada.

use crate::services::notification_delivery::{self as delivery, Outgoing};
use crate::services::notification_details::Kind;
use crate::services::notification_state::Shared;
use crate::services::notifications::NotificationPreferences;
use crate::services::notifications_rules::NotificationText;
use crate::services::notifications_system;
use std::fs;
use tauri::AppHandle;

/// El cambio de preferencias pasa a ocultar nombre y texto: lo ya entregado sobra.
pub(crate) fn hides_content(
    previous: &NotificationPreferences,
    next: &NotificationPreferences,
) -> bool {
    previous.show_content && !next.show_content
}

/// Retira los avisos entregados y borra las copias temporales de sus fotos.
pub(crate) fn retract(shared: &Shared) {
    notifications_system::withdraw_all();
    let _ = fs::remove_dir_all(shared.photo_dir());
}

/// Alguien escribió una respuesta en un aviso y no se va a enviar.
pub(crate) fn reply_lost(text: &str, locked: bool) -> bool {
    locked && !text.trim().is_empty()
}

fn locked_reply_text() -> NotificationText {
    NotificationText {
        title: crate::services::identity::app_name(),
        body: "Desbloquea para responder".into(),
    }
}

/// Aviso genérico, sin chat ni contenido. Responde a un gesto del usuario, así que no
/// pasa por el filtro de tipos ni por «No molestar».
pub(crate) fn notify_reply_lost(app: &AppHandle, shared: &Shared) {
    let outgoing = Outgoing {
        kind: Kind::Direct,
        text: locked_reply_text(),
        chat_jid: None,
        avatars: &[],
        actions: false,
        silent: true,
        id: Some("locked-reply".into()),
    };
    if delivery::deliver(app, shared, outgoing).is_err() {
        eprintln!("No se pudo mostrar la notificación");
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::notification_player::Player;
    use crate::services::notification_sounds::SoundLibrary;
    use std::sync::{atomic::AtomicBool, Mutex};

    fn prefs(show_content: bool) -> NotificationPreferences {
        NotificationPreferences {
            show_content,
            ..NotificationPreferences::default()
        }
    }

    #[test]
    fn solo_retira_al_pasar_a_ocultar_contenido() {
        assert!(hides_content(&prefs(true), &prefs(false)));
        assert!(!hides_content(&prefs(false), &prefs(false)));
        assert!(!hides_content(&prefs(false), &prefs(true)));
        assert!(!hides_content(&prefs(true), &prefs(true)));
    }

    #[test]
    fn retirar_borra_las_fotos_temporales() {
        let dir = std::env::temp_dir().join(format!("kiub-retract-{}", uuid::Uuid::new_v4()));
        let shared = Shared {
            prefs: Mutex::new(prefs(true)),
            details: Mutex::default(),
            active_chat: Mutex::new(None),
            focused: AtomicBool::new(false),
            library: SoundLibrary::new(&dir),
            data_dir: dir.clone(),
            ringer: Player::default(),
            effects: Player::default(),
            presentation: AtomicBool::new(false),
        };
        std::fs::create_dir_all(shared.photo_dir()).unwrap();
        std::fs::write(shared.photo_dir().join("foto.png"), b"x").unwrap();
        retract(&shared);
        assert!(!shared.photo_dir().exists());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn responder_bloqueada_avisa_sin_contenido() {
        assert!(reply_lost("hola", true));
        assert!(!reply_lost("hola", false));
        assert!(!reply_lost("  ", true));
        assert_eq!(locked_reply_text().body, "Desbloquea para responder");
    }
}
