//! Avisos de macOS con `UNUserNotificationCenter`.
//!
//! El framework solo funciona dentro de un `.app`: fuera de él `currentNotificationCenter`
//! lanza una excepción de Objective-C, así que todo pasa antes por [`available`].
//! Nunca se registran títulos, textos ni identificadores de chat.

use crate::services::notifications_system::{
    is_app_bundle, Permission, SystemNotification, CHAT_KEY,
};
use block2::{DynBlock, RcBlock};
use objc2::rc::Retained;
use objc2::runtime::{AnyObject, Bool, NSObject, NSObjectProtocol, ProtocolObject};
use objc2::{define_class, msg_send, AnyThread, DefinedClass};
use objc2_foundation::{NSArray, NSBundle, NSDictionary, NSError, NSString};
use objc2_user_notifications::{
    UNAuthorizationOptions, UNAuthorizationStatus, UNMutableNotificationContent, UNNotification,
    UNNotificationDefaultActionIdentifier, UNNotificationPresentationOptions,
    UNNotificationRequest, UNNotificationResponse, UNNotificationSettings, UNNotificationSound,
    UNUserNotificationCenter, UNUserNotificationCenterDelegate,
};
use std::ptr::NonNull;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::time::Duration;
use tauri::AppHandle;

/// Espera máxima de la consulta de ajustes; el sistema responde en milisegundos.
const SETTINGS_TIMEOUT: Duration = Duration::from_secs(3);

/// Hilo de los avisos que solo deben sonar con la app delante.
const SOUND_THREAD: &str = "solo-sonido";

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
            let thread = notification.request().content().threadIdentifier();
            let options = if thread.to_string() == SOUND_THREAD {
                UNNotificationPresentationOptions::Sound
            } else {
                UNNotificationPresentationOptions::Banner
                    | UNNotificationPresentationOptions::List
                    | UNNotificationPresentationOptions::Sound
            };
            completion.call((options,));
        }

        #[unsafe(method(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:))]
        fn did_receive(
            &self,
            _center: &UNUserNotificationCenter,
            response: &UNNotificationResponse,
            completion: &DynBlock<dyn Fn()>,
        ) {
            // SAFETY: constante exportada por el framework UserNotifications.
            let default_action = unsafe { UNNotificationDefaultActionIdentifier };
            if *response.actionIdentifier() == *default_action {
                crate::services::notifications_system::handle_click(
                    self.ivars(),
                    chat_of(response),
                );
            }
            completion.call(());
        }
    }
);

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

/// Entrega el aviso al sistema; el resultado queda disponible en [`delivery_failed`].
pub(crate) fn show(notification: &SystemNotification) -> Result<(), ()> {
    show_identified(notification, &uuid::Uuid::new_v4().to_string())
}

/// Como [`show`], con un identificador que permite retirar el aviso después.
pub(crate) fn show_identified(notification: &SystemNotification, id: &str) -> Result<(), ()> {
    let center = center().ok_or(())?;
    let content = UNMutableNotificationContent::new();
    content.setTitle(&NSString::from_str(&notification.title));
    content.setBody(&NSString::from_str(&notification.body));
    content.setThreadIdentifier(&NSString::from_str(notification.thread()));
    if notification.sound {
        content.setSound(Some(&UNNotificationSound::defaultSound()));
    }
    if let Some(chat) = notification.chat_jid.as_deref() {
        let key = NSString::from_str(CHAT_KEY);
        let value = NSString::from_str(chat);
        let info = NSDictionary::<NSString, NSString>::from_slices(&[&*key], &[&*value]);
        // SAFETY: claves y valores son NSString, válidos para una lista de propiedades.
        unsafe { content.setUserInfo(info.cast_unchecked::<AnyObject, AnyObject>()) };
    }
    let id = NSString::from_str(id);
    let request = UNNotificationRequest::requestWithIdentifier_content_trigger(&id, &content, None);
    let block = RcBlock::new(|error: *mut NSError| {
        FAILED.store(!error.is_null(), Ordering::Release);
    });
    center.addNotificationRequest_withCompletionHandler(&request, Some(&block));
    Ok(())
}

/// Hace sonar el aviso del sistema sin banner ni entrada en el Centro de avisos.
pub(crate) fn play_sound(id: &str) {
    let Some(center) = center() else {
        return;
    };
    let content = UNMutableNotificationContent::new();
    // Si la app dejara de estar delante, se vería este texto genérico.
    content.setTitle(&NSString::from_str("WhatsApp"));
    content.setBody(&NSString::from_str("Llamada entrante"));
    content.setThreadIdentifier(&NSString::from_str(SOUND_THREAD));
    content.setSound(Some(&UNNotificationSound::defaultSound()));
    let id = NSString::from_str(id);
    let request = UNNotificationRequest::requestWithIdentifier_content_trigger(&id, &content, None);
    center.addNotificationRequest_withCompletionHandler(&request, None);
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
