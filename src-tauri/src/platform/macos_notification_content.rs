//! Adjuntos, sonido y acciones de los avisos de macOS.

use objc2::rc::Retained;
use objc2_foundation::{NSArray, NSSet, NSString, NSURL};
use objc2_user_notifications::{
    UNMutableNotificationContent, UNNotificationAction, UNNotificationActionOptions,
    UNNotificationAttachment, UNNotificationCategory, UNNotificationCategoryOptions,
    UNNotificationSound, UNTextInputNotificationAction, UNUserNotificationCenter,
};
use std::{
    fs,
    path::{Path, PathBuf},
};

/// Categoría de los avisos de chat con botones.
pub(crate) const CHAT_CATEGORY: &str = "chat";
pub(crate) const REPLY_ACTION: &str = "reply";
pub(crate) const READ_ACTION: &str = "read";
/// Prefijo de las copias en `~/Library/Sounds`; solo esas se borran.
const PREFIX: &str = "whatsapp-app-";

/// `UNNotificationSound` solo lee del paquete o de `~/Library/Sounds`.
fn library_dir() -> Option<PathBuf> {
    Some(PathBuf::from(std::env::var_os("HOME")?).join("Library/Sounds"))
}

pub(crate) fn library_name(key: &str, source: &Path) -> String {
    let ext = source.extension().and_then(|e| e.to_str()).unwrap_or("wav");
    format!("{PREFIX}{key}.{ext}")
}

/// Deja una copia donde el sistema puede leerla y devuelve su nombre.
pub(crate) fn publish_sound(dir: &Path, key: &str, source: &Path) -> Option<String> {
    let name = library_name(key, source);
    let target = dir.join(&name);
    let size = |path: &Path| fs::metadata(path).map(|m| m.len()).ok();
    if size(&target) != size(source) {
        fs::create_dir_all(dir).ok()?;
        fs::copy(source, &target).ok()?;
    }
    Some(name)
}

/// Borra las copias propias que ya no usa ningún ajuste.
pub(crate) fn prune_sounds(dir: &Path, keep: &[String]) {
    for entry in fs::read_dir(dir).into_iter().flatten().flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with(PREFIX) && !keep.contains(&name) {
            let _ = fs::remove_file(entry.path());
        }
    }
}

pub(crate) fn prune_unused(keep: &[(String, PathBuf)]) {
    if let Some(dir) = library_dir() {
        let names: Vec<String> = keep.iter().map(|(k, p)| library_name(k, p)).collect();
        prune_sounds(&dir, &names);
    }
}

pub(crate) fn set_sound(content: &UNMutableNotificationContent, key: &str, source: &Path) {
    let sound = library_dir()
        .and_then(|dir| publish_sound(&dir, key, source))
        .map_or_else(UNNotificationSound::defaultSound, |name| {
            UNNotificationSound::soundNamed(&NSString::from_str(&name))
        });
    content.setSound(Some(&sound));
}

pub(crate) fn default_sound(content: &UNMutableNotificationContent) {
    content.setSound(Some(&UNNotificationSound::defaultSound()));
}

/// El sistema se lleva el archivo adjunto; si lo rechaza, se borra aquí.
pub(crate) fn attach_photo(content: &UNMutableNotificationContent, photo: &Path) {
    let Some(path) = photo.to_str() else {
        return;
    };
    let url = NSURL::fileURLWithPath(&NSString::from_str(path));
    // SAFETY: sin opciones, así que no hay tipos que respetar.
    let attachment = unsafe {
        UNNotificationAttachment::attachmentWithIdentifier_URL_options_error(
            &NSString::from_str("foto"),
            &url,
            None,
        )
    };
    match attachment {
        Ok(attachment) => {
            content.setAttachments(&NSArray::from_retained_slice(&[attachment]));
        }
        Err(_) => {
            let _ = fs::remove_file(photo);
        }
    }
}

/// Registra «Responder» y «Marcar como leído»; ninguna abre la app.
pub(crate) fn register_actions(center: &UNUserNotificationCenter) {
    let reply: Retained<UNNotificationAction> = Retained::into_super(
        UNTextInputNotificationAction::actionWithIdentifier_title_options_textInputButtonTitle_textInputPlaceholder(
            &NSString::from_str(REPLY_ACTION),
            &NSString::from_str("Responder"),
            UNNotificationActionOptions::AuthenticationRequired,
            &NSString::from_str("Enviar"),
            &NSString::from_str("Mensaje"),
        ),
    );
    let read = UNNotificationAction::actionWithIdentifier_title_options(
        &NSString::from_str(READ_ACTION),
        &NSString::from_str("Marcar como leído"),
        UNNotificationActionOptions::empty(),
    );
    let category = UNNotificationCategory::categoryWithIdentifier_actions_intentIdentifiers_options(
        &NSString::from_str(CHAT_CATEGORY),
        &NSArray::from_retained_slice(&[reply, read]),
        &NSArray::from_retained_slice(&[]),
        UNNotificationCategoryOptions::empty(),
    );
    center.setNotificationCategories(&NSSet::from_retained_slice(&[category]));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn publishes_and_prunes_only_its_own_copies() {
        let dir = std::env::temp_dir().join(format!("wa-lib-{}", uuid::Uuid::new_v4()));
        let library = dir.join("Sounds");
        fs::create_dir_all(&library).unwrap();
        let source = dir.join("a.wav");
        fs::write(&source, b"datos").unwrap();
        fs::write(library.join("ajeno.aiff"), b"x").unwrap();
        let name = publish_sound(&library, "builtin-mensaje", &source).unwrap();
        assert_eq!(name, "whatsapp-app-builtin-mensaje.wav");
        prune_sounds(&library, std::slice::from_ref(&name));
        assert!(library.join(&name).exists());
        prune_sounds(&library, &[]);
        assert!(!library.join(&name).exists() && library.join("ajeno.aiff").exists());
        fs::remove_dir_all(dir).unwrap();
    }
}
