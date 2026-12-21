//! Captura temporal y envío de archivos soltados, sin exponer rutas a la interfaz.
use super::*;
use tauri::Emitter;

fn attachment_kind(path: &Path) -> Option<&'static str> {
    ["image", "video", "audio", "document"]
        .into_iter()
        .find(|kind| valid_attachment(path, kind))
}

pub fn capture_drop(view: &Webview, event: &tauri::WebviewEvent) {
    if view.label() != "shell" {
        return;
    }
    let tauri::WebviewEvent::DragDrop(event) = event else {
        return;
    };
    let app = view.app_handle();
    if !app
        .state::<crate::services::lock::LockService>()
        .status()
        .is_ok_and(|v| !v.locked)
    {
        return;
    }
    let enabled = app
        .state::<DroppedFiles>()
        .0
        .lock()
        .is_ok_and(|state| state.active);
    if !enabled {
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
            let state = app.state::<DroppedFiles>();
            if let Ok(mut dropped) = state.0.lock() {
                if !dropped.active {
                    return;
                }
                let batch_id = uuid::Uuid::new_v4().to_string();
                dropped.batch_id = Some(batch_id.clone());
                dropped.files = paths
                    .iter()
                    .filter(|path| attachment_kind(path).is_some())
                    .take(20)
                    .cloned()
                    .map(Some)
                    .collect();
                dropped.expires =
                    Some(std::time::Instant::now() + std::time::Duration::from_secs(120));
                let files: Vec<_> = dropped.files.iter().enumerate().filter_map(|(index, path)| {
                    let path = path.as_ref()?;
                    Some(json!({ "batchId": batch_id, "index": index, "name": path.file_name()?.to_string_lossy(), "kind": attachment_kind(path)? }))
                }).collect();
                let _ = app.emit_to("shell", "wa://files-dropped", json!({"files": files}));
            };
        }
        _ => {}
    }
}

/// Descarta las rutas temporales asociadas al último arrastre.
#[tauri::command]
pub fn wa_clear_dropped(
    window: Webview,
    app: AppHandle,
    active: Option<bool>,
    batch_id: Option<String>,
) -> AppResult<()> {
    authorize(&window, &app)?;
    let state = app.state::<DroppedFiles>();
    let mut dropped = state.0.lock().map_err(|_| invalid())?;
    if active.is_none() && batch_id.as_deref() != dropped.batch_id.as_deref() {
        return Ok(());
    }
    if active == Some(dropped.active) {
        return Ok(());
    }
    dropped.files.clear();
    dropped.expires = None;
    dropped.batch_id = None;
    if let Some(active) = active {
        dropped.active = active;
    }
    Ok(())
}

/// Envía un archivo y conserva su ruta cuando falla para permitir el reintento.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn wa_send_dropped(
    window: Webview,
    app: AppHandle,
    index: usize,
    chat_jid: String,
    kind: String,
    caption: Option<String>,
    reply_to: Option<String>,
    client_id: String,
    batch_id: String,
) -> AppResult<Value> {
    authorize(&window, &app)?;
    if !valid_send(&chat_jid, &kind, &caption, &reply_to, &client_id) {
        return Err(invalid());
    }
    let path = {
        let state = app.state::<DroppedFiles>();
        let mut dropped = state.0.lock().map_err(|_| invalid())?;
        if dropped.batch_id.as_deref() != Some(batch_id.as_str()) {
            return Err(invalid());
        }
        if !dropped.active {
            return Err(invalid());
        }
        if dropped
            .expires
            .is_none_or(|expires| std::time::Instant::now() > expires)
        {
            dropped.files.clear();
            return Err(invalid());
        }
        dropped
            .files
            .get(index)
            .and_then(Clone::clone)
            .ok_or_else(invalid)?
    };
    if attachment_kind(&path) != Some(kind.as_str()) {
        return Err(invalid());
    }
    let real = path.canonicalize().map_err(|_| invalid())?;
    let value = execute(&window, &app, "send_media", json!({"chat_jid":chat_jid,"path":real.to_str().ok_or_else(invalid)?,"kind":kind,"caption":caption,"reply_to":reply_to,"client_id":client_id})).await?;
    let state = app.state::<DroppedFiles>();
    if let Ok(mut dropped) = state.0.lock() {
        if dropped.batch_id.as_deref() == Some(batch_id.as_str()) {
            if let Some(slot) = dropped.files.get_mut(index) {
                if slot.as_ref() == Some(&path) {
                    *slot = None;
                }
            }
        }
    }
    Ok(value)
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
