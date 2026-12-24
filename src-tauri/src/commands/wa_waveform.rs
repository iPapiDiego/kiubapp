//! Onda de un audio que no la trae: se calcula en local sobre la caché privada.
use super::wa_media::downloaded;
use crate::{
    services::voice::waveform::ogg_opus_waveform,
    utils::error::{AppError, AppResult},
};
use std::{fs::File, io::BufReader};
use tauri::{AppHandle, Webview};

/// Descarga (o reutiliza) el audio y devuelve hasta 64 niveles 0–100; `None` si
/// el formato no es Ogg/Opus. El trabajo de decodificar va fuera del hilo principal.
#[tauri::command]
pub async fn wa_audio_waveform(
    window: Webview,
    app: AppHandle,
    chat_jid: String,
    message_id: String,
) -> AppResult<Option<Vec<u8>>> {
    let (path, mime, _) = downloaded(&window, &app, chat_jid, message_id).await?;
    if !mime.starts_with("audio/ogg") && !mime.starts_with("application/ogg") {
        return Ok(None);
    }
    tauri::async_runtime::spawn_blocking(move || {
        File::open(path)
            .ok()
            .and_then(|file| ogg_opus_waveform(BufReader::new(file)))
    })
    .await
    .map_err(|_| AppError::InvalidInput("No se pudo leer el audio".into()))
}
