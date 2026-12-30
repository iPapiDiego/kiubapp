//! Órdenes autorizadas para consultar o solicitar la restauración de chats.
use crate::services::{
    chat_backup::{prompt_text, BackupEnv, BackupError, BackupStatus, ChatBackup, Prompt},
    wa_bridge::WaBridge,
};
use std::{path::PathBuf, sync::Arc};
use tauri::{AppHandle, Manager, Webview};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

struct Env {
    app: AppHandle,
    window: Webview,
    dir: PathBuf,
}
impl BackupEnv for Env {
    fn data_dir(&self) -> PathBuf {
        self.dir.clone()
    }
    fn locked(&self) -> bool {
        super::wa::authorize(&self.window, &self.app).is_err()
    }
    fn confirm(&self, prompt: Prompt) -> bool {
        let (send, receive) = std::sync::mpsc::channel();
        let mut dialog = self
            .app
            .dialog()
            .message(prompt_text(prompt))
            .title("Copia de chats")
            .kind(MessageDialogKind::Warning)
            .buttons(MessageDialogButtons::OkCancelCustom(
                "Continuar".into(),
                "Cancelar".into(),
            ));
        if let Some(window) = self
            .app
            .get_window(crate::services::window::MAIN_WINDOW_LABEL)
        {
            dialog = dialog.parent(&window);
        }
        dialog.show(move |accepted| {
            let _ = send.send(accepted);
        });
        receive.recv().unwrap_or(false)
    }
    fn storage_code(&self) -> Option<String> {
        let value = self.app.state::<Arc<WaBridge>>().storage_status();
        if value.get("phase")?.as_str()? != "error" {
            return None;
        }
        value.get("code")?.as_str().map(str::to_owned)
    }
    fn restart(&self) {
        let bridge = self.app.state::<Arc<WaBridge>>();
        bridge.restart_unresponsive();
        bridge.storage_retry();
    }
}
fn env(window: Webview, app: AppHandle) -> Result<Env, BackupError> {
    super::wa::authorize(&window, &app).map_err(|_| BackupError::Locked)?;
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|_| BackupError::Failed)?
        .join("wa");
    Ok(Env { app, window, dir })
}
/// Estado público de la copia válida de la cuenta actual.
#[tauri::command]
pub async fn wa_backup_status(
    window: Webview,
    app: AppHandle,
) -> Result<Option<BackupStatus>, BackupError> {
    let env = env(window, app)?;
    tauri::async_runtime::spawn_blocking(move || ChatBackup.status(&env))
        .await
        .map_err(|_| BackupError::Failed)?
}
/// Confirma y solicita restaurar, con una sola operación en curso.
#[tauri::command]
pub async fn wa_backup_restore(window: Webview, app: AppHandle) -> Result<(), BackupError> {
    let env = env(window, app)?;
    tauri::async_runtime::spawn_blocking(move || ChatBackup.restore(&env))
        .await
        .map_err(|_| BackupError::Failed)?
}
/// Confirma abrir sin copia previa cuando el almacenamiento está detenido por copia o espacio.
#[tauri::command]
pub async fn wa_backup_skip(window: Webview, app: AppHandle) -> Result<(), BackupError> {
    let env = env(window, app)?;
    tauri::async_runtime::spawn_blocking(move || ChatBackup.skip(&env))
        .await
        .map_err(|_| BackupError::Failed)?
}
