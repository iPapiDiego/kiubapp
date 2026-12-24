//! Avisos de macOS con `UNUserNotificationCenter`.
//!
//! El framework solo funciona dentro de un `.app`: fuera de él `currentNotificationCenter`
//! lanza una excepción de Objective-C, así que todo pasa antes por [`available`].
//! Nunca se registran títulos, textos ni identificadores de chat.

use crate::platform::macos_notification_content as media;
use crate::services::notifications_system::{
    is_app_bundle, Extras, Permission, SystemNotification, CHAT_KEY,
};
use block2::{DynBlock, RcBlock};
use objc2::rc::Retained;
use objc2::runtime::{AnyObject, Bool, NSObject, NSObjectProtocol, ProtocolObject};
use objc2::{define_class, msg_send, AnyThread, DefinedClass};
use objc2_foundation::{NSArray, NSBundle, NSDictionary, NSError, NSString};
use objc2_user_notifications::{
    UNAuthorizationOptions, UNAuthorizationStatus, UNMutableNotificationContent, UNNotification,
    UNNotificationDefaultActionIdentifier, UNNotificationPresentationOptions,
    UNNotificationRequest, UNNotificationResponse, UNNotificationSettings,
    UNTextInputNotificationResponse, UNUserNotificationCenter, UNUserNotificationCenterDelegate,
};
use std::ptr::NonNull;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::time::Duration;
use tauri::AppHandle;

/// Espera máxima de la consulta de ajustes; el sistema responde en milisegundos.
const SETTINGS_TIMEOUT: Duration = Duration::from_secs(3);

/// El último aviso o petición de permiso fue rechazado por el sistema.
static FAILED: AtomicBool = AtomicBool::new(false);

/// Indica si el proceso corre dentro de un `.app` con identificador.
pub(crate) fn available() -> bool {
    let bundle = NSBundle::mainBundle();
    bundle.bundleIdentifier().is_some() && is_app_bundle(&bundle.bundlePath().to_string())
}

fn center() -> Option<Retained<UNUserNotificationCenter>> {
    available().then(UNUserNotificationCenter::currentNotificationCenter)
}

define_class!(
    // SAFETY: NSObject no impone requisitos a sus subclases y el delegado no implementa Drop.
    #[unsafe(super(NSObject))]
    #[name = "WhatsAppNotificationDelegate"]
    #[ivars = AppHandle]
    struct Delegate;

    unsafe impl NSObjectProtocol for Delegate {}

    unsafe impl UNUserNotificationCenterDelegate for Delegate {
        #[unsafe(method(userNotificationCenter:willPresentNotification:withCompletionHandler:))]
        fn will_present(
            &self,
            _center: &UNUserNotificationCenter,
            notification: &UNNotification,
            completion: &DynBlock<dyn Fn(UNNotificationPresentationOptions)>,
        ) {
            // Las reglas ya descartaron el chat abierto: con la app delante también se muestra.
            let options = UNNotificationPresentationOptions::Banner
                | UNNotificationPresentationOptions::List
                | UNNotificationPresentationOptions::Sound;
            completion.call((options,));
        }

        #[unsafe(method(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:))]
        fn did_receive(
            &self,
            _center: &UNUserNotificationCenter,
            response: &UNNotificationResponse,
            completion: &DynBlock<dyn Fn()>,
        ) {
            handle_response(self.ivars(), response);
            completion.call(());
        }
    }
);

fn handle_response(app: &AppHandle, response: &UNNotificationResponse) {
    use crate::services::notification_actions as actions;
    // SAFETY: constante exportada por el framework UserNotifications.
    let default_action = unsafe { UNNotificationDefaultActionIdentifier };
    let action = response.actionIdentifier();
    if *action == *default_action {
        crate::services::notifications_system::handle_click(app, chat_of(response));
        return;
    }
    let Some(chat) = chat_of(response) else {
        return;
    };
    match action.to_string().as_str() {
        media::READ_ACTION => actions::mark_read(app, &chat),
        media::REPLY_ACTION => {
            let typed = <UNNotificationResponse as AsRef<AnyObject>>::as_ref(response)
                .downcast_ref::<UNTextInputNotificationResponse>();
            if let Some(typed) = typed {
                actions::reply(app, &chat, &typed.userText().to_string());
            }
        }
        _ => {}
    }
}

fn chat_of(response: &UNNotificationResponse) -> Option<String> {
    let info = response.notification().request().content().userInfo();
    let key = NSString::from_str(CHAT_KEY);
    let key: &AnyObject = &key;
    let value = info.objectForKey(key)?;
    value.downcast::<NSString>().ok().map(|jid| jid.to_string())
}

/// Instala el delegado del centro de avisos; debe llamarse una vez durante el arranque.
pub(crate) fn install(app: AppHandle) {
    let Some(center) = center() else {
        return;
    };
    let this = Delegate::alloc().set_ivars(app);
    // SAFETY: `init` de NSObject sobre una instancia recién reservada con sus ivars puestas.
    let delegate: Retained<Delegate> = unsafe { msg_send![super(this), init] };
    media::register_actions(&center);
    center.setDelegate(Some(ProtocolObject::from_ref(&*delegate)));
    // El centro guarda el delegado como referencia débil: vive lo que viva el proceso.
    std::mem::forget(delegate);
}

fn permission_from(status: UNAuthorizationStatus) -> Permission {
    match status {
        UNAuthorizationStatus::NotDetermined => Permission::NotDetermined,
        UNAuthorizationStatus::Denied => Permission::Denied,
        _ => Permission::Granted,
    }
}

fn with_permission(center: &UNUserNotificationCenter, done: impl Fn(Permission) + Send + 'static) {
    let block = RcBlock::new(move |settings: NonNull<UNNotificationSettings>| {
        // SAFETY: el sistema entrega un objeto válido durante la llamada del bloque.
        let settings = unsafe { settings.as_ref() };
        done(permission_from(settings.authorizationStatus()));
    });
    center.getNotificationSettingsWithCompletionHandler(&block);
}

/// Consulta el permiso actual. Bloquea: no llamar desde el hilo principal.
pub(crate) fn permission() -> Permission {
    let Some(center) = center() else {
        return Permission::Unavailable;
    };
    let (tx, rx) = mpsc::sync_channel(1);
    with_permission(&center, move |permission| {
        let _ = tx.try_send(permission);
    });
    rx.recv_timeout(SETTINGS_TIMEOUT)
        .unwrap_or(Permission::Unavailable)
}

/// Pide permiso solo si nunca se preguntó, sin esperar la respuesta del usuario.
pub(crate) fn request_if_undetermined(changed: impl Fn() + Clone + Send + 'static) {
    let Some(center) = center() else {
        return;
    };
    with_permission(&center, move |permission| {
        if permission != Permission::NotDetermined {
            return;
        }
        let changed = changed.clone();
        let block = RcBlock::new(move |_granted: Bool, error: *mut NSError| {
            FAILED.store(!error.is_null(), Ordering::Release);
            changed();
        });
        // Badge mantiene visible el contador del Dock dentro del bundle.
        UNUserNotificationCenter::currentNotificationCenter()
            .requestAuthorizationWithOptions_completionHandler(
                UNAuthorizationOptions::Alert
                    | UNAuthorizationOptions::Sound
                    | UNAuthorizationOptions::Badge,
                &block,
            );
    });
}

/// Entrega un aviso simple; el resultado queda disponible en [`delivery_failed`].
#[cfg(test)]
pub(crate) fn show(notification: &SystemNotification) -> Result<(), ()> {
    let extras = Extras {
        photo: None,
        actions: false,
        sound: None,
    };
    show_rich(notification, &extras, &uuid::Uuid::new_v4().to_string())
}

/// Como [`show`], con identificador, foto, acciones y sonido elegido.
pub(crate) fn show_rich(
    notification: &SystemNotification,
    extras: &Extras,
    id: &str,
) -> Result<(), ()> {
    let Some(center) = center() else {
        if let Some(photo) = &extras.photo {
            let _ = std::fs::remove_file(photo);
        }
        return Err(());
    };
    let content = content(notification);
    match &extras.sound {
        Some(sound) => media::set_sound(&content, &sound.key, &sound.path),
        None if notification.sound => media::default_sound(&content),
        None => {}
    }
    if let Some(photo) = &extras.photo {
        media::attach_photo(&content, photo);
    }
    if extras.actions {
        content.setCategoryIdentifier(&NSString::from_str(media::CHAT_CATEGORY));
    }
    add(&center, &content, id);
    Ok(())
}

fn content(notification: &SystemNotification) -> Retained<UNMutableNotificationContent> {
    let content = UNMutableNotificationContent::new();
    content.setTitle(&NSString::from_str(&notification.title));
    content.setBody(&NSString::from_str(&notification.body));
    content.setThreadIdentifier(&NSString::from_str(notification.thread()));
    if let Some(chat) = notification.chat_jid.as_deref() {
        let key = NSString::from_str(CHAT_KEY);
        let value = NSString::from_str(chat);
        let info = NSDictionary::<NSString, NSString>::from_slices(&[&*key], &[&*value]);
        // SAFETY: claves y valores son NSString, válidos para una lista de propiedades.
        unsafe { content.setUserInfo(info.cast_unchecked::<AnyObject, AnyObject>()) };
    }
    content
}

fn add(center: &UNUserNotificationCenter, content: &UNMutableNotificationContent, id: &str) {
    let id = NSString::from_str(id);
    let request = UNNotificationRequest::requestWithIdentifier_content_trigger(&id, content, None);
    let block = RcBlock::new(|error: *mut NSError| {
        FAILED.store(!error.is_null(), Ordering::Release);
    });
    center.addNotificationRequest_withCompletionHandler(&request, Some(&block));
}

/// Retira del Centro de notificaciones un aviso ya entregado o todavía pendiente.
pub(crate) fn withdraw(id: &str) {
    let Some(center) = center() else {
        return;
    };
    let ids = NSArray::from_retained_slice(&[NSString::from_str(id)]);
    center.removePendingNotificationRequestsWithIdentifiers(&ids);
    center.removeDeliveredNotificationsWithIdentifiers(&ids);
}

/// Retira todos los avisos de la app, entregados o pendientes.
pub(crate) fn withdraw_all() {
    let Some(center) = center() else {
        return;
    };
    center.removeAllPendingNotificationRequests();
    center.removeAllDeliveredNotifications();
}

/// El sistema rechazó el último aviso o la petición de permiso.
pub(crate) fn delivery_failed() -> bool {
    FAILED.load(Ordering::Acquire)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_binary_is_not_a_bundle_and_nothing_reaches_the_system() {
        assert!(!available());
        assert_eq!(permission(), Permission::Unavailable);
        let notification = SystemNotification {
            title: "t".into(),
            body: "b".into(),
            sound: false,
            chat_jid: None,
        };
        assert!(show(&notification).is_err());
        request_if_undetermined(|| {});
    }

    #[test]
    fn maps_authorization_status() {
        assert_eq!(
            permission_from(UNAuthorizationStatus::NotDetermined),
            Permission::NotDetermined
        );
        assert_eq!(
            permission_from(UNAuthorizationStatus::Denied),
            Permission::Denied
        );
        assert_eq!(
            permission_from(UNAuthorizationStatus::Provisional),
            Permission::Granted
        );
    }
}
