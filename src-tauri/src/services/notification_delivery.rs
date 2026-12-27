//! Única puerta de salida de los avisos: aplica tipo, «No molestar», privacidad,
//! sonido y foto, y entrega al sistema.

use crate::services::lock::LockService;
use crate::services::notification_details::{write_private, Kind};
use crate::services::notification_dnd::quiet_now;
use crate::services::notification_state::{content_hidden, Shared};
use crate::services::notifications_rules::NotificationText;
use crate::services::notifications_system::{self, Extras, Permission, SystemNotification};
use crate::services::wa_protocol::valid_writable_chat_jid;
use crate::utils::error::{AppError, AppResult};
use std::{fs, path::PathBuf, time::Duration};
use tauri::{AppHandle, Manager};

const MAX_PHOTO: u64 = 2 * 1024 * 1024;

/// Aviso redactado, todavía sin sonido ni foto.
pub(crate) struct Outgoing<'a> {
    pub kind: Kind,
    pub text: NotificationText,
    pub chat_jid: Option<String>,
    pub avatars: &'a [String],
    /// Permite «Responder» y «Marcar como leído».
    pub actions: bool,
    /// El sonido lo pone otro (tono de llamada en bucle).
    pub silent: bool,
    /// Identificador para retirarlo después.
    pub id: Option<String>,
}

pub(crate) fn locked(app: &AppHandle) -> bool {
    app.try_state::<LockService>()
        .and_then(|service| service.status().ok())
        .is_none_or(|status| status.locked)
}

/// Contenido oculto ahora: preferencia, bloqueo o modo presentación.
pub(crate) fn hides_content(app: &AppHandle, shared: &Shared) -> bool {
    content_hidden(
        shared.prefs().show_content,
        locked(app),
        shared.presentation(),
    )
}

/// Indica si un aviso de este tipo puede mostrarse ahora.
pub(crate) fn allowed(shared: &Shared, kind: Kind) -> bool {
    let details = shared.details();
    shared.prefs().enabled && details.setting(kind).enabled && !quiet_now(&details)
}

/// Copia privada y temporal de la primera miniatura ya cacheada.
fn photo(shared: &Shared, keys: &[String]) -> Option<PathBuf> {
    let source = keys.iter().find_map(|key| {
        let path = shared.data_dir.join("avatars").join(format!("{key}.png"));
        fs::symlink_metadata(&path)
            .is_ok_and(|meta| meta.is_file() && meta.len() <= MAX_PHOTO)
            .then_some(path)
    })?;
    let dir = shared.photo_dir();
    crate::services::cache::ensure_private_dir(&dir).ok()?;
    let target = dir.join(format!("{}.png", uuid::Uuid::new_v4()));
    write_private(&target, &fs::read(source).ok()?).ok()?;
    Some(target)
}

pub(crate) fn send(app: &AppHandle, shared: &Shared, outgoing: Outgoing<'_>) {
    if allowed(shared, outgoing.kind) && deliver(app, shared, outgoing).is_err() {
        eprintln!("No se pudo mostrar la notificación");
    }
}

/// Entrega sin mirar tipo ni «No molestar»: aviso de prueba y respuesta rechazada.
pub(crate) fn deliver(app: &AppHandle, shared: &Shared, outgoing: Outgoing<'_>) -> Result<(), ()> {
    let prefs = shared.prefs();
    let details = shared.details();
    // Bloqueada, sin contenido o en modo presentación: ni foto ni acciones.
    let private = hides_content(app, shared);
    let choice = details.sound_for(outgoing.kind, outgoing.chat_jid.as_deref());
    let sound = (prefs.sound && !outgoing.silent)
        .then(|| {
            shared
                .library
                .resolve(choice, outgoing.kind, &details.custom)
        })
        .flatten();
    let writable = outgoing
        .chat_jid
        .as_deref()
        .is_some_and(valid_writable_chat_jid);
    let extras = Extras {
        photo: (!private)
            .then(|| photo(shared, outgoing.avatars))
            .flatten(),
        actions: outgoing.actions && !private && writable,
        sound: sound.clone(),
    };
    let notification = SystemNotification {
        title: outgoing.text.title,
        body: outgoing.text.body,
        sound: sound.is_some(),
        chat_jid: outgoing.chat_jid,
    };
    let id = outgoing
        .id
        .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    notifications_system::show_rich(app, &notification, &extras, &id, &shared.effects)
}

/// Cuánto suena el tono de llamada de prueba.
const TEST_RING: Duration = Duration::from_secs(6);

/// Aviso neutro del tipo elegido, con su sonido, para comprobar permiso y volumen.
pub(crate) fn send_test(app: &AppHandle, shared: &Shared, kind: Kind) -> AppResult<()> {
    let failed = || AppError::Internal("No se pudo enviar el aviso de prueba".into());
    if !matches!(
        notifications_system::status().permission,
        Permission::Granted | Permission::System
    ) {
        return Err(failed());
    }
    let body = match kind {
        Kind::Direct => "Aviso de prueba: mensaje",
        Kind::Groups => "Aviso de prueba: grupo",
        Kind::Calls => "Aviso de prueba: llamada",
        Kind::Missed => "Aviso de prueba: llamada perdida",
        Kind::Reactions => "Aviso de prueba: reacción",
        Kind::Statuses => "Aviso de prueba: estado",
        Kind::Update => "Aviso de prueba: actualización",
    };
    let calling = kind == Kind::Calls;
    let details = shared.details();
    if calling && shared.prefs().sound {
        let choice = details.sound_for(kind, None);
        if let Some(sound) = shared.library.resolve(choice, kind, &details.custom) {
            shared.ringer.ring("test", &sound.path, TEST_RING);
        }
    }
    let text = NotificationText {
        title: crate::services::identity::app_name(),
        body: body.into(),
    };
    let outgoing = Outgoing {
        kind,
        text,
        chat_jid: None,
        avatars: &[],
        actions: false,
        silent: calling,
        id: Some("test".into()),
    };
    deliver(app, shared, outgoing).map_err(|_| failed())
}
