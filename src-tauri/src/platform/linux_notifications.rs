//! Avisos de Linux por D-Bus (`org.freedesktop.Notifications`).
//!
//! Solo se usa lo que el servidor anuncia en `GetCapabilities`: «actions»,
//! «sound» (indicaciones `sound-file` y `suppress-sound` de la especificación) e
//! «inline-reply» (extensión de KDE, señal `NotificationReplied`). Sin «sound»,
//! la app reproduce el archivo una vez.

use crate::services::notification_actions as actions;
use crate::services::notification_player::Player;
use crate::services::notifications_system::{Extras, SystemNotification};
use std::{
    collections::{HashMap, VecDeque},
    path::PathBuf,
    sync::{Mutex, OnceLock},
    thread,
    time::Duration,
};
use tauri::AppHandle;
use zbus::blocking::{Connection, Proxy};
use zbus::zvariant::Value;

const NAME: &str = "org.freedesktop.Notifications";
const PATH: &str = "/org/freedesktop/Notifications";
/// Avisos recientes que se pueden retirar o responder.
const MAX_OPEN: usize = 100;
const PHOTO_TTL: Duration = Duration::from_secs(30);

struct Open {
    id: String,
    server_id: u32,
    chat_jid: Option<String>,
    actions: bool,
}

static PROXY: OnceLock<Proxy<'static>> = OnceLock::new();
static OPEN: Mutex<VecDeque<Open>> = Mutex::new(VecDeque::new());

fn proxy() -> Option<&'static Proxy<'static>> {
    if let Some(proxy) = PROXY.get() {
        return Some(proxy);
    }
    let connection = Connection::session().ok()?;
    let proxy = Proxy::new(&connection, NAME, PATH, NAME).ok()?;
    Some(PROXY.get_or_init(|| proxy))
}

/// Chat de un aviso abierto y si admite acciones.
fn open_chat(server_id: u32) -> Option<(Option<String>, bool)> {
    let open = OPEN.lock().ok()?;
    let found = open.iter().find(|o| o.server_id == server_id)?;
    Some((found.chat_jid.clone(), found.actions))
}

fn invoked(app: &AppHandle, server_id: u32, key: &str) {
    let Some((chat, allowed)) = open_chat(server_id) else {
        return;
    };
    match (key, chat) {
        ("default", chat) => crate::services::notifications_system::handle_click(app, chat),
        ("read", Some(chat)) if allowed => actions::mark_read(app, &chat),
        _ => {}
    }
}

fn replied(app: &AppHandle, server_id: u32, text: &str) {
    if let Some((Some(chat), true)) = open_chat(server_id) {
        actions::reply(app, &chat, text);
    }
}

/// Escucha las pulsaciones durante toda la vida de la app.
pub(crate) fn install(app: AppHandle) {
    for signal in ["ActionInvoked", "NotificationReplied"] {
        let app = app.clone();
        let _ = thread::Builder::new()
            .name("notification-signals".into())
            .spawn(move || {
                let Some(Ok(messages)) = proxy().map(|p| p.receive_signal(signal)) else {
                    return;
                };
                for message in messages {
                    let body = message.body();
                    if let Ok((id, value)) = body.deserialize::<(u32, String)>() {
                        if signal == "ActionInvoked" {
                            invoked(&app, id, &value);
                        } else {
                            replied(&app, id, &value);
                        }
                    }
                }
            });
    }
}

fn escape(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

/// Botones según lo que anuncia el servidor, como pares clave y etiqueta.
fn buttons(capabilities: &[String], extras: &Extras) -> Vec<&'static str> {
    let has = |name: &str| capabilities.iter().any(|c| c == name);
    let mut buttons = Vec::new();
    if has("actions") {
        buttons.extend(["default", "Abrir"]);
        if extras.actions {
            buttons.extend(["read", "Marcar como leído"]);
            if has("inline-reply") {
                buttons.extend(["inline-reply", "Responder"]);
            }
        }
    }
    buttons
}

fn file_uri(path: &std::path::Path) -> Option<String> {
    tauri::Url::from_file_path(path).ok().map(String::from)
}

pub(crate) fn show(
    _app: &AppHandle,
    notification: &SystemNotification,
    extras: &Extras,
    id: &str,
    player: &Player,
) -> Result<(), ()> {
    let proxy = proxy().ok_or(())?;
    let capabilities: Vec<String> = proxy.call("GetCapabilities", &()).map_err(|_| ())?;
    let has = |name: &str| capabilities.iter().any(|c| c == name);
    let mut hints: HashMap<&str, Value<'_>> = HashMap::new();
    let mut own_sound: Option<PathBuf> = None;
    match &extras.sound {
        Some(sound) if has("sound") => {
            hints.insert(
                "sound-file",
                Value::from(sound.path.to_string_lossy().into_owned()),
            );
        }
        sound => {
            hints.insert("suppress-sound", Value::from(true));
            own_sound = sound.as_ref().map(|s| s.path.clone());
        }
    }
    if let Some(uri) = extras.photo.as_deref().and_then(file_uri) {
        hints.insert("image-path", Value::from(uri));
    }
    let body = if has("body-markup") {
        escape(&notification.body)
    } else {
        notification.body.clone()
    };
    let replaces = OPEN
        .lock()
        .ok()
        .and_then(|open| open.iter().find(|o| o.id == id).map(|o| o.server_id))
        .unwrap_or(0);
    let server_id: u32 = proxy
        .call(
            "Notify",
            &(
                crate::services::identity::app_name(),
                replaces,
                "",
                notification.title.as_str(),
                body.as_str(),
                buttons(&capabilities, extras),
                hints,
                -1i32,
            ),
        )
        .map_err(|_| ())?;
    remember(Open {
        id: id.to_string(),
        server_id,
        chat_jid: notification.chat_jid.clone(),
        actions: extras.actions,
    });
    if let Some(path) = own_sound {
        player.play_once(&path);
    }
    if let Some(photo) = extras.photo.clone() {
        let _ = thread::Builder::new().spawn(move || {
            thread::sleep(PHOTO_TTL);
            let _ = std::fs::remove_file(photo);
        });
    }
    Ok(())
}

fn remember(entry: Open) {
    if let Ok(mut open) = OPEN.lock() {
        open.retain(|o| o.id != entry.id && o.server_id != entry.server_id);
        open.push_back(entry);
        while open.len() > MAX_OPEN {
            open.pop_front();
        }
    }
}

pub(crate) fn withdraw(id: &str) {
    let server_id = OPEN
        .lock()
        .ok()
        .and_then(|open| open.iter().find(|o| o.id == id).map(|o| o.server_id));
    if let (Some(server_id), Some(proxy)) = (server_id, proxy()) {
        let _: Result<(), _> = proxy.call("CloseNotification", &(server_id,));
    }
}

/// Cierra los avisos abiertos en esta ejecución; el historial que guarde cada escritorio
/// queda fuera del alcance de la especificación.
pub(crate) fn withdraw_all() {
    let ids: Vec<u32> = match OPEN.lock() {
        Ok(mut open) => open.drain(..).map(|o| o.server_id).collect(),
        Err(_) => return,
    };
    for server_id in ids {
        if let Some(proxy) = proxy() {
            let _: Result<(), _> = proxy.call("CloseNotification", &(server_id,));
        }
    }
}
