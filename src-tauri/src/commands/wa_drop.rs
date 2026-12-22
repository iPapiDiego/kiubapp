//! Adjuntos (arrastre y selector): lote, envío y reintento sin exponer rutas.
use super::staging::{Item, Order, Outgoing};
use super::*;
use tauri::Emitter;

fn attachment_kind(path: &Path) -> Option<&'static str> {
    ["image", "video", "audio", "document"]
        .into_iter()
        .find(|kind| valid_attachment(path, kind))
}

fn known_kind(kind: &str) -> Option<&'static str> {
    ["image", "video", "audio", "document"]
        .into_iter()
        .find(|known| *known == kind)
}

fn unlocked(app: &AppHandle) -> bool {
    app.state::<crate::services::lock::LockService>()
        .status()
        .is_ok_and(|v| !v.locked)
}

/// Valida y copia hasta `room` archivos. Toca disco: fuera del hilo principal.
fn load_items(
    paths: &[PathBuf],
    kind: Option<&'static str>,
    room: usize,
    root: Option<&Path>,
) -> Vec<Item> {
    paths
        .iter()
        .filter_map(|path| Item::load(path, kind.or_else(|| attachment_kind(path))?, root))
        .take(room)
        .collect()
}

pub fn capture_drop(view: &Webview, event: &tauri::WebviewEvent) {
    if view.label() != "shell" {
        return;
    }
    let tauri::WebviewEvent::DragDrop(event) = event else {
        return;
    };
    let app = view.app_handle();
    if !unlocked(app) || !app.state::<DroppedFiles>().lock().active {
        return;
    }
    match event {
        tauri::DragDropEvent::Enter { .. } => {
            let _ = app.emit_to("shell", "wa://drag-state", true);
        }
        tauri::DragDropEvent::Leave => {
            let _ = app.emit_to("shell", "wa://drag-state", false);
        }
        tauri::DragDropEvent::Drop { paths, .. } => {
            let _ = app.emit_to("shell", "wa://drag-state", false);
            add_dropped(app.clone(), paths.clone());
        }
        _ => {}
    }
}

/// Carga en segundo plano; se descarta si el lote se vació o la app se bloqueó.
fn add_dropped(app: AppHandle, paths: Vec<PathBuf>) {
    let (rev, room, root, chat) = {
        let files = app.state::<DroppedFiles>();
        let state = files.lock();
        (
            state.batch_rev,
            state.room(),
            state.root(),
            state.chat.clone(),
        )
    };
    tauri::async_runtime::spawn_blocking(move || {
        let items = load_items(&paths, None, room, root.as_deref());
        if !unlocked(&app) {
            return;
        }
        let files = app.state::<DroppedFiles>();
        let mut state = files.lock();
        if !state.active || state.batch_rev != rev {
            return;
        }
        state.add(items);
        let _ = app.emit_to(
            "shell",
            "wa://files-dropped",
            json!({"files": state.list(), "chatJid": chat}),
        );
    });
}

/// Abre el selector múltiple, añade al lote (o crea uno) y devuelve el lote completo.
#[tauri::command]
pub async fn wa_pick_attachments(
    window: Webview,
    app: AppHandle,
    kind: String,
    batch_id: Option<String>,
) -> AppResult<Vec<Value>> {
    authorize(&window, &app)?;
    let kind = known_kind(&kind).ok_or_else(invalid)?;
    let (rev, room, root) = {
        let files = app.state::<DroppedFiles>();
        let state = files.lock();
        if !state.active || (batch_id.is_some() && batch_id != state.batch_id) {
            return Err(invalid());
        }
        (state.batch_rev, state.room(), state.root())
    };
    let handle = app.clone();
    let picked = tauri::async_runtime::spawn_blocking(move || {
        let Some(selected) = handle.dialog().file().blocking_pick_files() else {
            return Ok(Vec::new());
        };
        let paths: Vec<PathBuf> = selected
            .into_iter()
            .filter_map(|path| path.into_path().ok())
            .collect();
        let items = load_items(&paths, Some(kind), room, root.as_deref());
        if items.is_empty() && room > 0 && !paths.is_empty() {
            return Err(invalid());
        }
        Ok(items)
    })
    .await
    .map_err(|_| invalid())??;
    authorize(&window, &app)?;
    let files = app.state::<DroppedFiles>();
    let mut state = files.lock();
    if state.batch_rev != rev {
        return Ok(Vec::new());
    }
    state.add(picked);
    Ok(state.list())
}

/// Quita un adjunto del lote y borra su copia; los demás índices no cambian.
#[tauri::command]
pub fn wa_remove_attachment(
    window: Webview,
    app: AppHandle,
    batch_id: String,
    index: usize,
) -> AppResult<()> {
    authorize(&window, &app)?;
    if app.state::<DroppedFiles>().lock().remove(&batch_id, index) {
        Ok(())
    } else {
        Err(invalid())
    }
}

/// Descarta el lote visible (no la cola ni los reintentos) e informa del chat en pantalla.
#[tauri::command]
pub fn wa_clear_dropped(
    window: Webview,
    app: AppHandle,
    active: Option<bool>,
    batch_id: Option<String>,
    chat_jid: Option<String>,
) -> AppResult<()> {
    authorize(&window, &app)?;
    if chat_jid.as_deref().is_some_and(|jid| !valid_chat_jid(jid)) {
        return Err(invalid());
    }
    let files = app.state::<DroppedFiles>();
    let mut state = files.lock();
    if let Some(active) = active {
        state.set_scope(active, chat_jid);
    } else if batch_id.as_deref() == state.batch_id.as_deref() {
        state.clear_batch();
    }
    Ok(())
}

/// Separa todo el lote a la cola de salida en una sola llamada, al pulsar enviar.
#[tauri::command]
pub fn wa_enqueue_dropped(
    window: Webview,
    app: AppHandle,
    batch_id: String,
    items: Vec<Order>,
) -> AppResult<()> {
    authorize(&window, &app)?;
    let valid = !items.is_empty()
        && items.iter().all(|order| {
            valid_send(
                &order.chat_jid,
                &order.kind,
                &order.caption,
                &order.reply_to,
                &order.client_id,
            )
        });
    if valid && app.state::<DroppedFiles>().lock().enqueue(&batch_id, items) {
        Ok(())
    } else {
        Err(invalid())
    }
}

/// Revalida y envía; si falla, conserva el archivo por `client_id`.
async fn deliver(
    window: &Webview,
    app: &AppHandle,
    outgoing: Outgoing,
    purge_rev: u64,
) -> AppResult<Value> {
    let result = send_outgoing(window, app, &outgoing).await;
    if result.is_err() {
        app.state::<DroppedFiles>()
            .lock()
            .stash(outgoing, purge_rev);
    }
    result
}

async fn send_outgoing(window: &Webview, app: &AppHandle, outgoing: &Outgoing) -> AppResult<Value> {
    let item = &outgoing.item;
    if !valid_attachment(&item.path, item.kind) {
        return Err(invalid());
    }
    let real = item.path.canonicalize().map_err(|_| invalid())?;
    let args = json!({
        "chat_jid": outgoing.chat_jid, "path": real.to_str().ok_or_else(invalid)?,
        "kind": item.kind, "caption": outgoing.caption, "reply_to": outgoing.reply_to,
        "client_id": outgoing.client_id,
    });
    execute(window, app, "send_media", args).await
}

/// Sube un archivo de la cola; si falla, queda para reintentar.
#[tauri::command]
pub async fn wa_send_dropped(
    window: Webview,
    app: AppHandle,
    client_id: String,
) -> AppResult<Value> {
    authorize(&window, &app)?;
    let (outgoing, purge_rev) = {
        let files = app.state::<DroppedFiles>();
        let mut state = files.lock();
        let outgoing = state.take_queued(&client_id).ok_or_else(invalid)?;
        (outgoing, state.purge_rev)
    };
    deliver(&window, &app, outgoing, purge_rev).await
}

/// Reintenta un envío fallido con el mismo `client_id`.
#[tauri::command]
pub async fn wa_retry_attachment(
    window: Webview,
    app: AppHandle,
    client_id: String,
) -> AppResult<Value> {
    authorize(&window, &app)?;
    let (outgoing, purge_rev) = {
        let files = app.state::<DroppedFiles>();
        let mut state = files.lock();
        let outgoing = state.take_retry(&client_id).ok_or_else(invalid)?;
        (outgoing, state.purge_rev)
    };
    deliver(&window, &app, outgoing, purge_rev).await
}

/// Olvida un envío fallido: borra su copia y la fila que haya guardado el sidecar.
#[tauri::command]
pub async fn wa_discard_attachment(
    window: Webview,
    app: AppHandle,
    client_id: String,
    chat_jid: String,
) -> AppResult<()> {
    authorize(&window, &app)?;
    if !valid_writable_chat_jid(&chat_jid) || uuid::Uuid::parse_str(&client_id).is_err() {
        return Err(invalid());
    }
    app.state::<DroppedFiles>().lock().discard(&client_id);
    // Un sidecar anterior no conoce la orden: el descarte local ya está hecho.
    let args = json!({"chat_jid": chat_jid, "client_id": client_id});
    let _ = execute(&window, &app, "discard_failed", args).await;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn mixed_files_and_directories() {
        let root = std::env::temp_dir().join(format!("wa-drop-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();
        for (name, kind) in [
            ("a.png", "image"),
            ("b.mp4", "video"),
            ("c.pdf", "document"),
        ] {
            let path = root.join(name);
            fs::write(&path, b"fixture").unwrap();
            assert_eq!(attachment_kind(&path), Some(kind));
        }
        assert_eq!(attachment_kind(&root), None);
        assert_eq!(attachment_kind(&root.join("missing.pdf")), None);
        fs::remove_dir_all(root).unwrap();
    }
}

#[cfg(all(test, unix))]
mod symlink_tests {
    use super::*;
    #[test]
    fn rejects_untrusted_links_and_directories() {
        let root = std::env::temp_dir()
            .canonicalize()
            .unwrap()
            .join(format!("wa-links-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();
        let file = root.join("file.pdf");
        fs::write(&file, b"%PDF-test").unwrap();
        let link = root.join("link.pdf");
        std::os::unix::fs::symlink(&file, &link).unwrap();
        assert!(!valid_attachment(&link, "document"));
        let dir = root.join("dir");
        std::os::unix::fs::symlink(&root, &dir).unwrap();
        assert!(!valid_attachment(&dir.join("file.pdf"), "document"));
        assert!(!valid_attachment(&root, "document"));
        #[cfg(target_os = "macos")]
        {
            let temporary =
                PathBuf::from("/tmp").join(format!("wa-system-link-{}.pdf", uuid::Uuid::new_v4()));
            fs::write(&temporary, b"%PDF-test").unwrap();
            assert!(valid_attachment(&temporary, "document"));
            fs::remove_file(temporary).unwrap();
        }
        fs::remove_dir_all(root).unwrap();
    }
}
