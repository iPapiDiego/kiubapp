//! Entrega de avisos al sistema: permiso, estado y clic pendiente.
//!
//! macOS usa `platform::macos_notifications` y Linux `platform::linux_notifications`.

use crate::services::lock::LockService;
use crate::services::notification_player::Player;
use crate::services::notification_sounds::SoundRef;
#[cfg(any(target_os = "macos", target_os = "linux", test))]
use crate::services::wa_protocol::valid_chat_jid;
use crate::utils::error::{AppError, AppResult};
use serde::Serialize;
use std::{path::PathBuf, sync::Mutex};
#[cfg(any(target_os = "macos", target_os = "linux"))]
use tauri::Emitter;
use tauri::{AppHandle, Manager};

/// Aviso a la interfaz de que hay un clic pendiente; no lleva datos.
#[cfg(any(target_os = "macos", target_os = "linux"))]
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

/// Aviso ya redactado, listo para el sistema.
pub(crate) struct SystemNotification {
    pub title: String,
    pub body: String,
    /// Linux decide con `Extras::sound`.
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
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
    #[cfg(any(target_os = "macos", target_os = "linux", test))]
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
#[cfg(any(target_os = "macos", target_os = "linux"))]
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
        let _ = enabled;
        #[cfg(target_os = "linux")]
        crate::platform::linux_notifications::install(app.clone());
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

/// Acompañamiento de un aviso: foto temporal, acciones y sonido elegido.
pub(crate) struct Extras {
    /// Copia privada; el sistema o la app la borran después.
    pub photo: Option<PathBuf>,
    /// «Responder» y «Marcar como leído».
    pub actions: bool,
    pub sound: Option<SoundRef>,
}

/// Entrega el aviso con un identificador que permite retirarlo después.
pub(crate) fn show_rich(
    app: &AppHandle,
    notification: &SystemNotification,
    extras: &Extras,
    id: &str,
    player: &Player,
) -> Result<(), ()> {
    #[cfg(target_os = "macos")]
    {
        let _ = (app, player);
        crate::platform::macos_notifications::show_rich(notification, extras, id)
    }
    #[cfg(target_os = "linux")]
    {
        crate::platform::linux_notifications::show(app, notification, extras, id, player)
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        let _ = (app, notification, extras, id, player);
        Err(())
    }
}

/// Retira un aviso identificado.
pub(crate) fn withdraw(id: &str) {
    #[cfg(target_os = "macos")]
    crate::platform::macos_notifications::withdraw(id);
    #[cfg(target_os = "linux")]
    crate::platform::linux_notifications::withdraw(id);
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    let _ = id;
}

/// Retira todos los avisos de la app que el sistema permita retirar.
pub(crate) fn withdraw_all() {
    #[cfg(target_os = "macos")]
    crate::platform::macos_notifications::withdraw_all();
    #[cfg(target_os = "linux")]
    crate::platform::linux_notifications::withdraw_all();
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
