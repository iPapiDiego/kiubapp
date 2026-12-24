//! Copiar una imagen y compartir un archivo, solo desde la caché multimedia propia.
use super::{wa::authorize, wa_media::downloaded};
use crate::utils::error::{AppError, AppResult};
use serde::Deserialize;
use std::{
    path::{Path, PathBuf},
    sync::mpsc,
    time::Duration,
};
use tauri::{AppHandle, Manager, Webview};

/// Rectángulo del botón, en píxeles CSS de la ventana.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ShareAnchor {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

impl ShareAnchor {
    fn rect(&self) -> AppResult<[f64; 4]> {
        let rect = [self.x, self.y, self.width, self.height];
        if rect.iter().all(|v| v.is_finite() && v.abs() <= 100_000.0) {
            Ok(rect)
        } else {
            Err(failed())
        }
    }
}

fn failed() -> AppError {
    AppError::InvalidInput("No se pudo completar la acción".into())
}

async fn wait(receive: mpsc::Receiver<bool>) -> AppResult<()> {
    let done =
        tauri::async_runtime::spawn_blocking(move || receive.recv_timeout(Duration::from_secs(10)))
            .await
            .map_err(|_| failed())?;
    match done {
        Ok(true) => Ok(()),
        _ => Err(failed()),
    }
}

/// Copia al portapapeles la imagen de un mensaje.
#[tauri::command]
pub async fn wa_copy_image(
    window: Webview,
    app: AppHandle,
    chat_jid: String,
    message_id: String,
) -> AppResult<()> {
    let (path, mime, _) = downloaded(&window, &app, chat_jid, message_id).await?;
    if !mime.starts_with("image/") {
        return Err(failed());
    }
    authorize(&window, &app)?;
    let (send, receive) = mpsc::channel();
    app.run_on_main_thread(move || {
        let _ = send.send(crate::platform::copy_image(&path));
    })
    .map_err(|_| failed())?;
    wait(receive).await
}

/// Nombre seguro para el archivo que verá quien reciba lo compartido.
fn share_name(raw: &str) -> Option<String> {
    let name = Path::new(raw).file_name()?.to_str()?;
    let clean: String = name
        .chars()
        .filter(|c| !c.is_control() && !matches!(c, '/' | '\\' | ':'))
        .take(120)
        .collect();
    let clean = clean.trim().trim_start_matches('.').to_string();
    (!clean.is_empty()).then_some(clean)
}

/// Borra la copia compartida: al arrancar, al bloquear y al cerrar sesión.
pub(crate) fn purge_shared(cache: &Path) {
    let dir = cache.join("wa-share");
    if dir.symlink_metadata().is_ok_and(|m| m.is_dir()) {
        let _ = std::fs::remove_dir_all(dir);
    }
}

/// Deja una única copia con nombre legible en la caché privada de compartir.
fn named_copy(source: &Path, cache: &Path, name: &str) -> AppResult<PathBuf> {
    let dir = cache.join("wa-share");
    if dir.symlink_metadata().is_ok_and(|m| m.is_dir()) {
        std::fs::remove_dir_all(&dir).map_err(|_| failed())?;
    }
    std::fs::create_dir(&dir).map_err(|_| failed())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700))
            .map_err(|_| failed())?;
    }
    let target = dir.join(name);
    std::fs::copy(source, &target).map_err(|_| failed())?;
    Ok(target)
}

/// Abre el menú «Compartir» de macOS; en Linux no está disponible.
#[tauri::command]
pub async fn wa_share_media(
    window: Webview,
    app: AppHandle,
    chat_jid: String,
    message_id: String,
    anchor: ShareAnchor,
    file_name: Option<String>,
) -> AppResult<()> {
    let rect = anchor.rect()?;
    let (mut path, _, _) = downloaded(&window, &app, chat_jid, message_id).await?;
    if let Some(name) = file_name.as_deref().and_then(share_name) {
        let cache = app.path().app_cache_dir().map_err(|_| failed())?;
        path = named_copy(&path, &cache, &name)?;
    }
    authorize(&window, &app)?;
    #[cfg(target_os = "macos")]
    {
        let (send, receive) = mpsc::channel();
        window
            .with_webview(move |webview| {
                let _ = send.send(crate::platform::share_file(webview, &path, rect));
            })
            .map_err(|_| failed())?;
        wait(receive).await
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (path, rect);
        Err(AppError::Unsupported)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shared_names_cannot_escape_the_folder() {
        assert_eq!(share_name("../../etc/passwd").as_deref(), Some("passwd"));
        assert_eq!(share_name(".oculto").as_deref(), Some("oculto"));
        assert_eq!(
            share_name("informe\n: final.pdf").as_deref(),
            Some("informe final.pdf")
        );
        assert_eq!(share_name(".."), None);
        assert_eq!(share_name("..."), None);
    }

    #[test]
    fn anchor_rejects_non_finite_values() {
        let anchor = |x| ShareAnchor {
            x,
            y: 0.0,
            width: 1.0,
            height: 1.0,
        };
        assert!(anchor(10.0).rect().is_ok());
        assert!(anchor(f64::NAN).rect().is_err());
        assert!(anchor(f64::INFINITY).rect().is_err());
    }
}
