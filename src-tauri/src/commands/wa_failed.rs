//! Copias privadas de adjuntos pendientes y recuperación por chat.
use super::{
    staging::{Item, Outgoing},
    *,
};
use crate::services::{
    failed_attachments::{FailedMetadata, FailedStoreError},
    failed_epochs::FailedEpochs,
    wa_bridge::WaBridge,
};
use std::{
    path::Path,
    sync::{
        atomic::{AtomicUsize, Ordering},
        Arc,
    },
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::Emitter;

fn epoch(bridge: &WaBridge) -> Option<String> {
    let value = bridge.request("account_epoch", json!({})).ok()?;
    let id = value.get("epoch")?.as_str()?;
    uuid::Uuid::parse_str(id)
        .ok()
        .filter(|u| u.to_string() == id)?;
    Some(id.into())
}
// 0: recuperar, 1: ya enviado, 2: aún no se puede decidir.
fn disposition(message: &Value) -> u8 {
    if message.is_null() {
        return 0;
    }
    match message.get("status") {
        Some(Value::Null) | None => 1,
        Some(Value::String(status)) if status == "failed" => 0,
        Some(Value::String(status)) if matches!(status.as_str(), "sent" | "delivered" | "read") => {
            1
        }
        _ => 2,
    }
}
fn free_space(path: &Path) -> Option<u64> {
    let out = std::process::Command::new("df")
        .arg("-Pk")
        .arg(path)
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .last()?
        .split_whitespace()
        .nth(3)?
        .parse::<u64>()
        .ok()?
        .checked_mul(1024)
}

pub(super) async fn send_outgoing(
    window: &Webview,
    app: &AppHandle,
    outgoing: &Outgoing,
) -> AppResult<Value> {
    let item = &outgoing.item;
    let manager = app.state::<Arc<FailedEpochs>>().inner().clone();
    // Un reintento de una copia guardada se descifra fuera del hilo de interfaz.
    let opened = if manager.owns(&item.path) {
        let manager = manager.clone();
        let id = outgoing.client_id.clone();
        Some(
            tauri::async_runtime::spawn_blocking(move || manager.open_stored(&id))
                .await
                .map_err(|_| invalid())?
                .ok_or_else(invalid)?,
        )
    } else {
        None
    };
    let source = opened.as_ref().map_or(item.path.as_path(), |o| o.path());
    validate_attachment(source, item.kind).map_err(AttachmentProblem::error)?;
    let real = source.canonicalize().map_err(|_| invalid())?;
    let mut args = json!({
        "chat_jid": outgoing.chat_jid, "path": real.to_str().ok_or_else(invalid)?,
        "kind": item.kind, "caption": outgoing.caption, "reply_to": outgoing.reply_to,
        "client_id": outgoing.client_id,
    });
    if !outgoing.mentions.is_empty() {
        args["mentions"] = json!(outgoing.mentions);
    }
    execute(window, app, "send_media", args).await
}

/// Solo se avisa cuando un envío ya ha fallado y no cabe su copia.
fn warns(failed: bool, result: Option<FailedStoreError>) -> bool {
    failed && result == Some(FailedStoreError::Limit)
}

/// Comienza una copia sin bloquear el hilo de interfaz ni el envío.
pub(super) fn schedule(
    app: &AppHandle,
    outgoing: Outgoing,
    copies: Arc<AtomicUsize>,
    failed: bool,
) {
    let manager = app.state::<Arc<FailedEpochs>>().inner().clone();
    let bridge = app.state::<Arc<WaBridge>>().inner().clone();
    let app = app.clone();
    let Some(token) = manager.token(&outgoing.client_id) else {
        copies.fetch_sub(1, Ordering::AcqRel);
        return;
    };
    if !manager.start_copy() {
        copies.fetch_sub(1, Ordering::AcqRel);
        return;
    }
    std::thread::spawn(move || {
        let id = outgoing.client_id.clone();
        let result = copy(&manager, &bridge, token, &outgoing);
        if warns(failed, result)
            && manager.current(&id, token)
            && app
                .state::<crate::services::lock::LockService>()
                .status()
                .is_ok_and(|s| !s.locked)
        {
            let _ = app.emit_to(
                "shell",
                "wa://failed-attachment-storage",
                "No hay espacio para conservar este adjunto: si cierras la app, se perderá.",
            );
        }
        copies.fetch_sub(1, Ordering::AcqRel);
        manager.finish_copy();
    });
}

/// Guarda la copia en la carpeta de la cuenta actual; `None` si no hubo error que contar.
fn copy(
    manager: &FailedEpochs,
    bridge: &WaBridge,
    token: (u64, u64),
    outgoing: &Outgoing,
) -> Option<FailedStoreError> {
    let id = &outgoing.client_id;
    let account = epoch(bridge)?;
    manager.set_key(bridge.attachments_key());
    let store = manager.activate_for(&account, id, token)?;
    let generation = store.generation();
    // La limpieza es oportunista: si falla no impide conservar este adjunto.
    let _ = store.cleanup();
    let _ = manager.cleanup_other_epochs(&account);
    let metadata = FailedMetadata {
        client_id: id.clone(),
        chat_jid: outgoing.chat_jid.clone(),
        kind: outgoing.item.kind.into(),
        name: outgoing.item.name.clone(),
        caption: outgoing.caption.clone(),
        reply_to: outgoing.reply_to.clone(),
        size: outgoing.item.size,
        created_at: SystemTime::now().duration_since(UNIX_EPOCH).ok()?.as_secs(),
        reason: "interrupted_or_failed".into(),
        mentions: outgoing.mentions.clone(),
    };
    store
        .save_checked(
            generation,
            &outgoing.item.path,
            &metadata,
            free_space,
            || manager.current(id, token) && epoch(bridge).as_deref() == Some(account.as_str()),
        )
        .err()
}

/// Deja un envío fallido listo para reintentar. Si su copia no llegó a guardarse
/// (sin sitio o sidecar ocupado) se intenta otra vez.
pub(super) fn keep(app: &AppHandle, outgoing: Outgoing, purge_rev: u64) {
    let files = app.state::<DroppedFiles>();
    let mut state = files.lock();
    let again = (state.purge_rev == purge_rev).then(|| (outgoing.clone(), state.begin_copy()));
    state.stash(outgoing, purge_rev);
    drop(state);
    if let Some((job, copies)) = again {
        schedule(app, job, copies, true);
    }
}

/// Invalida en memoria y borra la copia fuera del hilo de interfaz.
pub(super) fn remove(app: &AppHandle, id: &str) {
    let manager = app.state::<Arc<FailedEpochs>>().inner().clone();
    if let Some(store) = manager.cancel(id) {
        let id = id.to_owned();
        std::thread::spawn(move || {
            let _ = store.remove(&id);
        });
    }
}

/// Un registro guardado se acepta por su ruta cifrada; los de la 1.3.0, por su archivo.
fn listable(path: &Path, kind: &str) -> bool {
    path.file_name() == Some("data.enc".as_ref()) || valid_attachment(path, kind)
}

/// Activa la cuenta tras el arranque y convierte en segundo plano las copias de la 1.3.0.
fn activate_and_convert(manager: &Arc<FailedEpochs>, bridge: &WaBridge) {
    manager.set_key(bridge.attachments_key());
    let Some(account) = epoch(bridge) else {
        return;
    };
    let Some(store) = manager.activate(&account) else {
        return;
    };
    let _ = store.convert_legacy();
}

/// Lanzado por el supervisor cuando el sidecar termina de abrir el almacenamiento.
pub(crate) fn convert_legacy_after_startup(app: &AppHandle) {
    let Some(manager) = app
        .try_state::<Arc<FailedEpochs>>()
        .map(|state| state.inner().clone())
    else {
        return;
    };
    let Some(bridge) = app
        .try_state::<Arc<WaBridge>>()
        .map(|state| state.inner().clone())
    else {
        return;
    };
    activate_and_convert(&manager, &bridge);
}

/// Recupera los fallidos del chat abierto tras validar la cuenta y cada archivo.
#[tauri::command]
pub async fn wa_failed_attachments(
    window: Webview,
    app: AppHandle,
    chat_jid: String,
) -> AppResult<Value> {
    authorize(&window, &app)?;
    if !valid_writable_chat_jid(&chat_jid) {
        return Err(invalid());
    }
    let manager = app.state::<Arc<FailedEpochs>>().inner().clone();
    let bridge = app.state::<Arc<WaBridge>>().inner().clone();
    let scope = app.state::<DroppedFiles>().lock().purge_rev;
    let jid = chat_jid.clone();
    let out = tauri::async_runtime::spawn_blocking(move || {
        let account = epoch(&bridge)?;
        manager.set_key(bridge.attachments_key());
        let store = manager.activate(&account)?;
        let generation = store.generation();
        let _ = store.cleanup();
        let _ = manager.cleanup_other_epochs(&account);
        let records = store.list(listable).ok()?;
        let mut result = Vec::new();
        for record in records.into_iter().filter(|r| r.metadata.chat_jid == jid) {
            let id = &record.metadata.client_id;
            // Un registro que el sidecar no reconoce no oculta a los demás.
            let Ok(response) =
                bridge.request("attachment_lookup", json!({"chat_jid":jid,"client_id":id}))
            else {
                continue;
            };
            match disposition(response.get("message").unwrap_or(&Value::Null)) {
                1 => {
                    let _ = store.remove(id);
                    continue;
                }
                2 => continue,
                _ => {}
            }
            let kind = match record.metadata.kind.as_str() {
                "image" => "image",
                "video" => "video",
                "audio" => "audio",
                "document" => "document",
                _ => continue,
            };
            // Sin vista previa: la interfaz no la recibe y copiarla retendría el bloqueo.
            let item = Item::stored(
                &record.metadata.name,
                kind,
                record.metadata.size,
                record.path.clone(),
            );
            result.push((record.metadata, item));
        }
        if store.generation() != generation || epoch(&bridge).as_deref() != Some(account.as_str()) {
            return None;
        }
        std::thread::spawn(move || {
            let _ = store.convert_legacy();
        });
        Some(result)
    })
    .await
    .map_err(|_| invalid())?
    .ok_or_else(invalid)?;
    authorize(&window, &app)?;
    let files = app.state::<DroppedFiles>();
    let mut state = files.lock();
    if state.purge_rev != scope {
        return Err(invalid());
    }
    let mut result = Vec::new();
    for (m, item) in out {
        if state.in_flight(&m.client_id) {
            continue;
        }
        result.push(json!({"client_id":m.client_id, "chat_jid":m.chat_jid, "kind":m.kind, "name":m.name, "size":m.size, "caption":m.caption, "reply_to":m.reply_to, "created_at":m.created_at, "mentions":m.mentions}));
        // Se vuelve a listar aunque ya esté en memoria: la interfaz pudo descartarlo.
        if state.has_retry(&m.client_id) {
            continue;
        }
        let rev = state.purge_rev;
        state.stash(
            Outgoing {
                item,
                chat_jid: m.chat_jid,
                caption: m.caption,
                reply_to: m.reply_to,
                client_id: m.client_id,
                mentions: m.mentions,
            },
            rev,
        );
    }
    Ok(json!(result))
}

#[cfg(test)]
#[path = "wa_failed_status_tests.rs"]
mod status_tests;

#[cfg(test)]
#[path = "wa_failed_extra_tests.rs"]
mod extra_tests;
