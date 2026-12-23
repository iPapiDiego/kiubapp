//! Comando de solo lectura con el uso de la caché multimedia y de la sesión.

use crate::commands::wa::{authorize, request};
use crate::utils::error::{AppError, AppResult};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Webview};

#[derive(Debug, Deserialize)]
struct SidecarStorageUsage {
    used_bytes: u64,
    limit_bytes: u64,
    photos_bytes: u64,
    videos_bytes: u64,
    audios_bytes: u64,
    documents_bytes: u64,
    others_bytes: u64,
    chats_session_bytes: u64,
}

/// Uso de almacenamiento en bytes, sin rutas ni datos de conversaciones.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageUsage {
    /// Bytes ocupados por la caché multimedia.
    pub used_bytes: u64,
    /// Límite máximo configurado para la caché multimedia.
    pub limit_bytes: u64,
    /// Bytes de fotos cacheadas.
    pub photos_bytes: u64,
    /// Bytes de vídeos cacheados.
    pub videos_bytes: u64,
    /// Bytes de audios y notas de voz cacheados.
    pub audios_bytes: u64,
    /// Bytes de documentos cacheados.
    pub documents_bytes: u64,
    /// Bytes de otros archivos cacheados (stickers).
    pub others_bytes: u64,
    /// Bytes de chats y sesión local, sin incluir la caché multimedia.
    pub chats_session_bytes: u64,
}

fn invalid_usage() -> AppError {
    AppError::Internal("No se pudo consultar el almacenamiento".into())
}

fn parse_usage(data: Value) -> AppResult<StorageUsage> {
    let raw: SidecarStorageUsage = serde_json::from_value(data).map_err(|_| invalid_usage())?;
    let parts = raw
        .photos_bytes
        .checked_add(raw.videos_bytes)
        .and_then(|sum| sum.checked_add(raw.audios_bytes))
        .and_then(|sum| sum.checked_add(raw.documents_bytes))
        .and_then(|sum| sum.checked_add(raw.others_bytes))
        .ok_or_else(invalid_usage)?;
    if parts != raw.used_bytes || raw.used_bytes > raw.limit_bytes {
        return Err(invalid_usage());
    }
    Ok(StorageUsage {
        used_bytes: raw.used_bytes,
        limit_bytes: raw.limit_bytes,
        photos_bytes: raw.photos_bytes,
        videos_bytes: raw.videos_bytes,
        audios_bytes: raw.audios_bytes,
        documents_bytes: raw.documents_bytes,
        others_bytes: raw.others_bytes,
        chats_session_bytes: raw.chats_session_bytes,
    })
}

/// Ahorro en segundo plano: el sidecar devuelve al sistema la memoria libre.
#[tauri::command]
pub async fn wa_free_memory(window: Webview, app: AppHandle) -> AppResult<()> {
    authorize(&window, &app)?;
    request(app, "free_memory", json!({})).await?;
    Ok(())
}

/// Devuelve el uso de la caché multimedia y de los datos de sesión.
#[tauri::command]
pub async fn storage_usage(window: Webview, app: AppHandle) -> AppResult<StorageUsage> {
    authorize(&window, &app)?;
    let data = request(app.clone(), "storage_usage", json!({})).await?;
    authorize(&window, &app)?;
    parse_usage(data)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_valid_usage_and_rejects_inconsistent_totals() {
        let valid = match parse_usage(json!({
            "used_bytes": 600,
            "limit_bytes": 10737418240_u64,
            "photos_bytes": 300,
            "videos_bytes": 100,
            "audios_bytes": 100,
            "documents_bytes": 50,
            "others_bytes": 50,
            "chats_session_bytes": 80
        })) {
            Ok(usage) => usage,
            Err(_) => panic!("valid usage rejected"),
        };
        assert_eq!(valid.used_bytes, 600);
        assert_eq!(valid.chats_session_bytes, 80);
        assert!(parse_usage(json!({
            "used_bytes": 601,
            "limit_bytes": 1000,
            "photos_bytes": 300,
            "videos_bytes": 100,
            "audios_bytes": 100,
            "documents_bytes": 50,
            "others_bytes": 50,
            "chats_session_bytes": 80
        }))
        .is_err());
        assert!(parse_usage(json!({
            "used_bytes": 1001,
            "limit_bytes": 1000,
            "photos_bytes": 1001,
            "videos_bytes": 0,
            "audios_bytes": 0,
            "documents_bytes": 0,
            "others_bytes": 0,
            "chats_session_bytes": 0
        }))
        .is_err());
    }
}
