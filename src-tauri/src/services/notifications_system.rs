//! Entrega de avisos al sistema: permiso, estado, clic pendiente y aviso de prueba.
//!
//! macOS usa `platform::macos_notifications`; Linux conserva el plugin de Tauri.

use crate::services::lock::LockService;
#[cfg(any(target_os = "macos", test))]
use crate::services::wa_protocol::valid_chat_jid;
use crate::utils::error::{AppError, AppResult};
use serde::Serialize;
use std::sync::Mutex;
#[cfg(target_os = "macos")]
use tauri::Emitter;
use tauri::{AppHandle, Manager};

/// Aviso a la interfaz de que hay un clic pendiente; no lleva datos.
#[cfg(target_os = "macos")]
pub const CLICK_EVENT: &str = "notification://open";
/// Aviso a la interfaz de que cambió el permiso del sistema.
#[cfg(target_os = "macos")]
const PERMISSION_EVENT: &str = "notification://permission";
/// Clave de `userInfo` con el chat del aviso.
#[cfg(target_os = "macos")]
pub(crate) const CHAT_KEY: &str = "chat";
/// Hilo de los avisos que no pertenecen a un chat concreto.
#[cfg(any(target_os = "macos", test))]
const SUMMARY_THREAD: &str = "resumen";

/// Permiso de avisos según el sistema operativo.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub enum Permission {
    Granted,
    Denied,
    NotDetermined,
    /// macOS sin `.app`, o el sistema no respondió.
    Unavailable,
    /// Linux: lo gestiona el escritorio y no se puede consultar.
    System,
}

/// Estado que muestra Ajustes > Notificaciones.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct NotificationStatus {
    pub permission: Permission,
    /// Mensaje fijo y sin datos privados.
    pub error: Option<&'static str>,
}

/// Construye el estado visible a partir del permiso y del último resultado de entrega.
pub(crate) fn status_of(permission: Permission, delivery_failed: bool) -> NotificationStatus {
    let error = match permission {
        Permission::Unavailable => {
            Some("Esta copia no puede mostrar avisos: abre la app como paquete .app.")
        }
        _ if delivery_failed => Some("El sistema rechazó el último aviso."),
        _ => None,
    };
    NotificationStatus { permission, error }
}

/// Indica si la ruta del paquete principal es una aplicación de macOS.
#[cfg(any(target_os = "macos", test))]
pub(crate) fn is_app_bundle(path: &str) -> bool {
    path.trim_end_matches('/').ends_with(".app")
}

/// Aviso ya redactado, listo para el sistema. Linux no usa el chat.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub(crate) struct SystemNotification {
    pub title: String,
    pub body: String,
    pub sound: bool,
    pub chat_jid: Option<String>,
}

impl SystemNotification {
    /// Agrupador del Centro de notificaciones: uno por chat.
    #[cfg(any(target_os = "macos", test))]
    pub(crate) fn thread(&self) -> &str {
        self.chat_jid.as_deref().unwrap_or(SUMMARY_THREAD)
    }
}

/// Clic en un aviso que la interfaz todavía no ha atendido.
#[derive(Default)]
pub struct PendingClick(Mutex<Option<String>>);

impl PendingClick {
    /// Guarda el chat pulsado; un identificador inválido o ausente solo abre la ventana.
    #[cfg(any(target_os = "macos", test))]
    pub(crate) fn set(&self, chat_jid: Option<String>) {
        if let Ok(mut pending) = self.0.lock() {
            *pending = chat_jid.filter(|jid| valid_chat_jid(jid));
        }
    }

    /// Entrega el chat una sola vez y nunca con la app bloqueada.
    pub(crate) fn take(&self, locked: bool) -> Option<String> {
        if locked {
            return None;
        }
        self.0.lock().ok().and_then(|mut pending| pending.take())
    }

    pub(crate) fn clear(&self) {
        if let Ok(mut pending) = self.0.lock() {
            *pending = None;
        }
    }
}

/// Abre la ventana y deja el chat pendiente hasta que la interfaz desbloqueada lo pida.
#[cfg(target_os = "macos")]
pub(crate) fn handle_click(app: &AppHandle, chat_jid: Option<String>) {
    if let Some(pending) = app.try_state::<PendingClick>() {
        pending.set(chat_jid);
    }
    if let Some(window) = app.get_window(crate::services::window::MAIN_WINDOW_LABEL) {
        let _ = window.unminimize();
    }
    crate::services::window::show_main_window(app);
    let _ = app.emit_to("shell", CLICK_EVENT, ());
}

/// Chat del último clic, si la app está desbloqueada.
pub fn take_click(app: &AppHandle) -> AppResult<Option<String>> {
    let locked = app.state::<LockService>().status()?.locked;
    Ok(app.state::<PendingClick>().take(locked))
}

/// Prepara el sistema de avisos al arrancar. Con los avisos activos pide el permiso
/// si nunca se preguntó.
pub(crate) fn setup(app: &AppHandle, enabled: bool) {
    app.manage(PendingClick::default());
    #[cfg(target_os = "macos")]
    {
        crate::platform::macos_notifications::install(app.clone());
        if enabled {
            request_permission(app);
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        use tauri_plugin_notification::NotificationExt;
        let _ = enabled;
        let click_app = app.clone();
        let registered = app.notification().on_action(move |performed| {
            if performed.action_id() == "tap" {
                crate::services::window::show_main_window(&click_app);
            }
        });
        if registered.is_err() {
            eprintln!("No se pudo registrar la acción de notificaciones");
        }
    }
}

/// Pide permiso si hace falta, sin bloquear.
pub(crate) fn request_permission(app: &AppHandle) {
    #[cfg(target_os = "macos")]
    {
        let app = app.clone();
        crate::platform::macos_notifications::request_if_undetermined(move || {
            let _ = app.emit_to("shell", PERMISSION_EVENT, ());
        });
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
    }
}

/// Estado actual. Puede bloquear unos instantes: no llamar desde el hilo principal.
pub fn status() -> NotificationStatus {
    #[cfg(target_os = "macos")]
    {
        use crate::platform::macos_notifications as mac;
        status_of(mac::permission(), mac::delivery_failed())
    }
    #[cfg(not(target_os = "macos"))]
    {
        status_of(Permission::System, false)
    }
}

/// Entrega el aviso al sistema.
pub(crate) fn show(app: &AppHandle, notification: &SystemNotification) -> Result<(), ()> {
    #[cfg(target_os = "macos")]
    {
        let _ = app;
        crate::platform::macos_notifications::show(notification)
    }
    #[cfg(not(target_os = "macos"))]
    {
        use tauri_plugin_notification::NotificationExt;
        let mut builder = app
            .notification()
            .builder()
            .title(&notification.title)
            .body(&notification.body);
        if notification.sound {
            builder = builder.sound("default");
        }
        builder.show().map_err(|_| ())
    }
}

/// Entrega un aviso que luego se podrá retirar con [`withdraw`]. En Linux el
/// plugin no permite retirarlo: lo gestiona el escritorio.
pub(crate) fn show_identified(
    app: &AppHandle,
    notification: &SystemNotification,
    id: &str,
) -> Result<(), ()> {
    #[cfg(target_os = "macos")]
    {
        let _ = app;
        crate::platform::macos_notifications::show_identified(notification, id)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = id;
        show(app, notification)
    }
}

/// Retira un aviso identificado, donde la plataforma lo permite.
pub(crate) fn withdraw(id: &str) {
    #[cfg(target_os = "macos")]
    crate::platform::macos_notifications::withdraw(id);
    #[cfg(not(target_os = "macos"))]
    let _ = id;
}

/// Suena sin banner, para cuando el aviso ya está en pantalla. El plugin de Linux
/// no permite sonar sin mostrar otra notificación.
pub(crate) fn play_sound(id: &str) {
    #[cfg(target_os = "macos")]
    crate::platform::macos_notifications::play_sound(id);
    #[cfg(not(target_os = "macos"))]
    let _ = id;
}

/// Envía un aviso neutro para comprobar permiso, banner y sonido.
pub fn send_test(app: &AppHandle, sound: bool) -> AppResult<()> {
    let failed = || AppError::Internal("No se pudo enviar el aviso de prueba".into());
    if !matches!(
        status().permission,
        Permission::Granted | Permission::System
    ) {
        return Err(failed());
    }
    let notification = SystemNotification {
        title: "WhatsApp".into(),
        body: "Aviso de prueba".into(),
        sound,
        chat_jid: None,
    };
    show(app, &notification).map_err(|_| failed())
}

/// Abre el panel Notificaciones de Ajustes del Sistema (solo macOS).
pub fn open_system_settings(app: &AppHandle) -> AppResult<()> {
    #[cfg(target_os = "macos")]
    {
        use tauri_plugin_opener::OpenerExt;
        let url = format!(
            "x-apple.systempreferences:com.apple.Notifications-Settings.extension?id={}",
            app.config().identifier
        );
        app.opener()
            .open_url(url, None::<&str>)
            .map_err(|_| AppError::Internal("No se pudieron abrir los Ajustes del Sistema".into()))
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        Err(AppError::Unsupported)
    }
}

#[cfg(test)]
#[path = "notifications_system_tests.rs"]
mod tests;
