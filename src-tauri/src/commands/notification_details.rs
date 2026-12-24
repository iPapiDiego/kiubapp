//! Comandos de los ajustes por tipo, los sonidos, «No molestar» y la prueba.

use super::wa::authorize;
use crate::services::notification_delivery;
use crate::services::notification_details::{
    Kind, NotificationDetails, Schedule, TypeSetting, MAX_CUSTOM_SOUNDS,
};
use crate::services::notification_sounds::{system_sounds, valid_choice};
use crate::services::notifications::NotificationService;
use crate::utils::error::{AppError, AppResult};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, Webview};
use tauri_plugin_dialog::DialogExt;

/// Ajustes visibles más los sonidos que ofrece este equipo.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DetailsView {
    details: NotificationDetails,
    system_sounds: Vec<String>,
}

/// Lo que la pantalla de ajustes puede cambiar de una vez.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DetailsInput {
    direct: TypeSetting,
    groups: TypeSetting,
    groups_mentions_only: bool,
    calls: TypeSetting,
    missed: TypeSetting,
    reactions: TypeSetting,
    statuses: TypeSetting,
    update: TypeSetting,
    dnd_until: Option<u64>,
    dnd_schedule: Option<Schedule>,
}

fn view(details: NotificationDetails) -> DetailsView {
    DetailsView {
        details,
        system_sounds: system_sounds(),
    }
}

fn invalid() -> AppError {
    AppError::InvalidInput("Parámetros inválidos".into())
}

fn kind_of(value: &str) -> AppResult<Kind> {
    Kind::parse(value).ok_or_else(invalid)
}

#[tauri::command]
pub async fn get_notification_details(window: Webview, app: AppHandle) -> AppResult<DetailsView> {
    authorize(&window, &app)?;
    Ok(view(app.state::<NotificationService>().details()))
}

#[tauri::command]
pub async fn set_notification_details(
    window: Webview,
    app: AppHandle,
    params: DetailsInput,
) -> AppResult<DetailsView> {
    authorize(&window, &app)?;
    let service = app.state::<NotificationService>();
    let next = service.update_details(|details| {
        details.direct = params.direct;
        details.groups = params.groups;
        details.groups_mentions_only = params.groups_mentions_only;
        details.calls = params.calls;
        details.missed = params.missed;
        details.reactions = params.reactions;
        details.statuses = params.statuses;
        details.update = params.update;
        details.dnd_until = params.dnd_until;
        details.dnd_schedule = params.dnd_schedule;
    })?;
    Ok(view(next))
}

/// Sonido propio de un chat; sin valor vuelve al del tipo.
#[tauri::command]
pub async fn set_chat_notification_sound(
    window: Webview,
    app: AppHandle,
    chat_jid: String,
    sound: Option<String>,
) -> AppResult<DetailsView> {
    authorize(&window, &app)?;
    if !crate::services::wa_protocol::valid_chat_jid(&chat_jid) {
        return Err(invalid());
    }
    let next = app
        .state::<NotificationService>()
        .update_details(|details| match sound {
            Some(sound) => {
                details.chat_sounds.insert(chat_jid, sound);
            }
            None => {
                details.chat_sounds.remove(&chat_jid);
            }
        })?;
    Ok(view(next))
}

/// Copia de la preferencia de confirmaciones de lectura.
#[tauri::command]
pub async fn set_notification_read_receipts(
    window: Webview,
    app: AppHandle,
    read_receipts: bool,
) -> AppResult<()> {
    authorize(&window, &app)?;
    let service = app.state::<NotificationService>();
    if service.details().read_receipts != read_receipts {
        service.update_details(|details| details.read_receipts = read_receipts)?;
    }
    Ok(())
}

/// «Escuchar»: suena una vez; «Ninguno» solo para lo que sonaba.
#[tauri::command]
pub async fn preview_notification_sound(
    window: Webview,
    app: AppHandle,
    sound: String,
    kind: String,
) -> AppResult<()> {
    authorize(&window, &app)?;
    let kind = kind_of(&kind)?;
    let service = app.state::<NotificationService>();
    let custom = service.details().custom;
    let ids: Vec<String> = custom.iter().map(|c| c.id.clone()).collect();
    if !valid_choice(&sound, &ids) {
        return Err(invalid());
    }
    let shared = service.shared();
    match shared.library.resolve(&sound, kind, &custom) {
        Some(found) => shared.effects.play_once(&found.path),
        None => shared.effects.stop_all(),
    }
    Ok(())
}

/// Selector nativo; valida y copia. `None` si se cancela.
#[tauri::command]
pub async fn import_notification_sound(
    window: Webview,
    app: AppHandle,
) -> AppResult<Option<DetailsView>> {
    authorize(&window, &app)?;
    let picker = app.clone();
    let failed = || AppError::Internal("No se pudo abrir el archivo".into());
    let picked = tauri::async_runtime::spawn_blocking(move || {
        let extensions: &[&str] = if cfg!(target_os = "macos") {
            &["wav", "aiff", "aif"]
        } else {
            &["wav", "aiff", "aif", "ogg", "oga", "opus"]
        };
        picker
            .dialog()
            .file()
            .add_filter("Sonidos", extensions)
            .blocking_pick_file()
    })
    .await
    .map_err(|_| failed())?;
    let Some(picked) = picked else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(|_| failed())?;
    // La app pudo bloquearse mientras el selector estaba abierto.
    authorize(&window, &app)?;
    let service = app.state::<NotificationService>();
    if service.details().custom.len() >= MAX_CUSTOM_SOUNDS {
        return Err(AppError::InvalidInput(
            "Quita un sonido propio antes de añadir otro".into(),
        ));
    }
    let sound = service.shared().library.import(&path)?;
    let copy = sound.clone();
    match service.update_details(|details| details.custom.push(sound)) {
        Ok(next) => Ok(Some(view(next))),
        Err(error) => {
            service.shared().library.remove(&copy);
            Err(error)
        }
    }
}

/// Quita un sonido copiado; quien lo usaba vuelve al predeterminado.
#[tauri::command]
pub async fn remove_notification_sound(
    window: Webview,
    app: AppHandle,
    id: String,
) -> AppResult<DetailsView> {
    authorize(&window, &app)?;
    let service = app.state::<NotificationService>();
    let sound = service
        .details()
        .custom
        .into_iter()
        .find(|c| c.id == id)
        .ok_or_else(invalid)?;
    let next = service.update_details(|details| details.custom.retain(|c| c.id != id))?;
    service.shared().library.remove(&sound);
    Ok(view(next))
}

/// Aviso de prueba del tipo elegido.
#[tauri::command]
pub async fn send_test_notification(
    window: Webview,
    app: AppHandle,
    kind: Option<String>,
) -> AppResult<()> {
    authorize(&window, &app)?;
    let kind = kind.as_deref().map_or(Ok(Kind::Direct), kind_of)?;
    tauri::async_runtime::spawn_blocking(move || {
        let service = app.state::<NotificationService>();
        notification_delivery::send_test(&app, service.shared(), kind)
    })
    .await
    .map_err(|_| AppError::Internal("No se pudo enviar el aviso de prueba".into()))?
}
