//! Exportación a PDF mediante el diálogo de impresión del sistema.
//!
//! El comando `export_print` imprime la webview local «shell» (donde vive la
//! zona de impresión con `@media print`), nunca la webview remota. En macOS
//! `Webview::print()` usa `NSPrintOperation` de WKWebView y en Linux el diálogo
//! de impresión de WebKitGTK, que permite «Imprimir en archivo» con salida PDF.
//! No se escriben copias ni temporales: la persona elige el destino en el
//! diálogo del sistema.
//!
//! `Webview::print()` solo entrega el trabajo al bucle principal y vuelve antes
//! de que el diálogo termine (o incluso antes de que lea el contenido), así que
//! la interfaz conserva la zona de impresión con un margen de seguridad.
//!
//! `export_photo_cached` solo mira la caché privada de fotos ya descargadas
//! (vista previa reducida u original acotado) sin llamar al sidecar, sin
//! escribir ni tocar la fecha de uso del LRU.

use crate::services::lock::LockService;
use crate::services::notifications::NotificationService;
use crate::services::wa_protocol::valid_chat_jid;
use crate::utils::error::{AppError, AppResult};
use ring::digest::{digest, SHA256};
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager, Webview};

/// Motivo local que impide abrir el diálogo de impresión o leer la caché.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ExportBlock {
    /// La aplicación está bloqueada con PIN o sesión.
    Locked,
    /// El modo presentación está activo y no debe salir contenido.
    Presentation,
}

/// Decide si el estado local bloquea la exportación (el bloqueo manda).
fn blocked(locked: bool, presentation: bool) -> Option<ExportBlock> {
    if locked {
        Some(ExportBlock::Locked)
    } else if presentation {
        Some(ExportBlock::Presentation)
    } else {
        None
    }
}

/// Traduce un bloqueo a error tipado; la interfaz explica el motivo concreto.
fn deny(_reason: ExportBlock) -> AppError {
    AppError::LockError
}

/// Autoriza la webview local «shell» y comprueba bloqueo y modo presentación.
fn ensure_allowed(window: &Webview, app: &AppHandle) -> AppResult<()> {
    super::lock::authorize(window)?;
    let locked = app.state::<LockService>().status()?.locked;
    let presentation = app.state::<NotificationService>().presentation();
    match blocked(locked, presentation) {
        Some(reason) => Err(deny(reason)),
        None => Ok(()),
    }
}

/// Abre el diálogo de impresión del sistema sobre la webview que llama.
///
/// La autorización exige la webview local «shell» y la app desbloqueada; también
/// rechaza el modo presentación. Devuelve en cuanto el trabajo se encola en el
/// bucle principal. El frontend mantiene la zona de impresión hasta que el
/// diálogo termina, se cancela, se bloquea la app o cambia la cuenta.
#[tauri::command]
pub fn export_print(window: Webview, app: AppHandle) -> AppResult<()> {
    ensure_allowed(&window, &app)?;
    window
        .print()
        .map_err(|_| AppError::Internal("No se pudo abrir el diálogo de impresión".into()))
}

/// Peso máximo del original que se acepta para reducir en el navegador (15 MiB).
const MAX_ORIGINAL_BYTES: u64 = 15 * 1024 * 1024;

/// Tipo de archivo local encontrado en la caché privada.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum CachedPhotoKind {
    Preview,
    Original,
}

/// Foto ya descargada que la interfaz puede mostrar sin pedir nada al sidecar.
#[derive(Debug, Serialize)]
pub struct CachedPhoto {
    pub url: String,
    pub kind: CachedPhotoKind,
}

fn invalid() -> AppError {
    AppError::InvalidInput("Archivo o parámetros no permitidos".into())
}

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 256
}

/// Extensiones fijas de imagen admitidas; cualquier otro MIME se rechaza.
fn image_extension(mime: &str) -> Option<&'static str> {
    let base = mime
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    match base.as_str() {
        "image/jpeg" => Some("jpg"),
        "image/png" => Some("png"),
        "image/webp" => Some("webp"),
        _ => None,
    }
}

fn validate_photo_target(chat_jid: &str, message_id: &str, mime: &str) -> AppResult<&'static str> {
    if !valid_chat_jid(chat_jid) || !valid_id(message_id) {
        return Err(invalid());
    }
    image_extension(mime).ok_or_else(invalid)
}

/// Réplica única de la regla de nombres de la caché del sidecar:
/// `sidecar/internal/media/cache.go` (`key` = SHA-256 hexadecimal de
/// `chat\0id` y `path` = clave + extensión), `sidecar/internal/media/mime.go`
/// (`extension`: MIME base en minúsculas) y `sidecar/internal/media/preview.go`
/// (`previewSpace` = `"preview\0"`). Si Go cambia la regla, no se encuentra el
/// archivo y la interfaz cae a la miniatura incrustada, nunca a un error.
fn cache_file_name(
    kind: CachedPhotoKind,
    chat_jid: &str,
    message_id: &str,
    image_ext: &str,
) -> String {
    let (prefix, ext) = match kind {
        CachedPhotoKind::Preview => ("preview\0", "jpg"),
        CachedPhotoKind::Original => ("", image_ext),
    };
    let mut input = Vec::with_capacity(prefix.len() + chat_jid.len() + 1 + message_id.len());
    input.extend_from_slice(prefix.as_bytes());
    input.extend_from_slice(chat_jid.as_bytes());
    input.push(0);
    input.extend_from_slice(message_id.as_bytes());
    let hash = digest(&SHA256, &input);
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut name = String::with_capacity(hash.as_ref().len() * 2 + 1 + ext.len());
    for byte in hash.as_ref() {
        name.push(char::from(HEX[usize::from(byte >> 4)]));
        name.push(char::from(HEX[usize::from(byte & 0x0f)]));
    }
    name.push('.');
    name.push_str(ext);
    name
}

fn cache_root(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_cache_dir()
        .ok()
        .map(|dir| dir.join("wa-media"))
}

/// Valida el archivo con la misma comprobación de `wa_media` y, si se pide,
/// limita su tamaño. Solo lee metadatos: no abre ni modifica el archivo.
fn cached_file(root: &Path, name: &str, max_bytes: Option<u64>) -> Option<PathBuf> {
    let path = root.join(name);
    let checked = super::wa_media::checked_cache_file(&path, root).ok()?;
    if let Some(limit) = max_bytes {
        if fs::metadata(&checked).ok()?.len() > limit {
            return None;
        }
    }
    Some(checked)
}

/// Prefiere la vista previa de 800 px; si no existe, el original de 15 MiB o menos.
fn find_cached_photo(
    root: &Path,
    chat_jid: &str,
    message_id: &str,
    image_ext: &str,
) -> Option<(PathBuf, CachedPhotoKind)> {
    // Rechaza una raíz que sea enlace simbólico antes de resolverla, igual que
    // `wa_media::checked_cache_file`; luego se trabaja con la ruta canónica.
    let meta = fs::symlink_metadata(root).ok()?;
    if meta.file_type().is_symlink() || !meta.is_dir() {
        return None;
    }
    let canonical = root.canonicalize().ok()?;
    let preview_name = cache_file_name(CachedPhotoKind::Preview, chat_jid, message_id, image_ext);
    if let Some(path) = cached_file(&canonical, &preview_name, None) {
        return Some((path, CachedPhotoKind::Preview));
    }
    let original_name = cache_file_name(CachedPhotoKind::Original, chat_jid, message_id, image_ext);
    cached_file(&canonical, &original_name, Some(MAX_ORIGINAL_BYTES))
        .map(|path| (path, CachedPhotoKind::Original))
}

/// Mismo origen de assets que `wa_media.rs` (`convertFileSrc`).
fn asset_origin() -> &'static str {
    if cfg!(any(windows, target_os = "android")) {
        "http://asset.localhost"
    } else {
        "asset://localhost"
    }
}

/// Misma codificación de ruta que `wa_media::encode_asset_path`.
fn encode_asset_path(path: &str) -> String {
    const HEX: &[u8; 16] = b"0123456789ABCDEF";
    let mut encoded = String::with_capacity(path.len());
    for byte in path.bytes() {
        if byte.is_ascii_alphanumeric()
            || matches!(
                byte,
                b'-' | b'_' | b'.' | b'!' | b'~' | b'*' | b'\'' | b'(' | b')'
            )
        {
            encoded.push(char::from(byte));
        } else {
            encoded.push('%');
            encoded.push(char::from(HEX[usize::from(byte >> 4)]));
            encoded.push(char::from(HEX[usize::from(byte & 0x0f)]));
        }
    }
    encoded
}

fn asset_file_url(path: &Path) -> AppResult<String> {
    let path = path.to_str().ok_or_else(invalid)?;
    Ok(format!("{}/{}", asset_origin(), encode_asset_path(path)))
}

/// Busca una foto ya descargada en la caché local sin descargar ni escribir.
///
/// Mismas guardas que `export_print` antes y después de leer. Solo acepta
/// JID, id y MIME de imagen válidos; devuelve `null` si no está en caché o si
/// el archivo ya no está, para que la interfaz use la miniatura incrustada.
#[tauri::command]
pub fn export_photo_cached(
    window: Webview,
    app: AppHandle,
    chat_jid: String,
    message_id: String,
    mime: String,
) -> AppResult<Option<CachedPhoto>> {
    ensure_allowed(&window, &app)?;
    let image_ext = validate_photo_target(&chat_jid, &message_id, &mime)?;
    let Some(root) = cache_root(&app) else {
        return Ok(None);
    };
    let Some((path, kind)) = find_cached_photo(&root, &chat_jid, &message_id, image_ext) else {
        return Ok(None);
    };
    let url = asset_file_url(&path)?;
    // El estado pudo cambiar mientras se leía la caché: no se entrega nada si pasa.
    ensure_allowed(&window, &app)?;
    Ok(Some(CachedPhoto { url, kind }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_locked_and_presentation_and_allows_normal_use() {
        assert_eq!(blocked(false, false), None);
        assert_eq!(blocked(true, false), Some(ExportBlock::Locked));
        assert_eq!(blocked(false, true), Some(ExportBlock::Presentation));
        // Con la app bloqueada nunca se revela el modo presentación.
        assert_eq!(blocked(true, true), Some(ExportBlock::Locked));
    }

    #[test]
    fn denied_exports_return_a_typed_serializable_error() {
        for reason in [ExportBlock::Locked, ExportBlock::Presentation] {
            let error = deny(reason);
            assert!(matches!(error, AppError::LockError));
            let json = serde_json::to_string(&error).expect("el error debe serializarse");
            assert_eq!(json, "\"No se pudo completar la operación de bloqueo\"");
        }
    }

    #[test]
    fn cache_names_match_the_real_sidecar_media_code() {
        // Valores fijados ejecutando `go test ./internal/media` con el código real:
        // key() + extension() de cache.go/mime.go y previewSpace de preview.go.
        let chat = "120363000000000000@g.us";
        let id = "ABCDEF0123456789";
        assert_eq!(
            cache_file_name(CachedPhotoKind::Preview, chat, id, "jpg"),
            "f7143defb3254b931aee3f1aa16dda7f158d37699b048758d807e3cbea50f8f4.jpg"
        );
        assert_eq!(
            cache_file_name(CachedPhotoKind::Original, chat, id, "jpg"),
            "71de15d2d60df54f83b9b734a3a76f3ae54fb4ed88e3ac0a9202bacfb0b45da1.jpg"
        );
        assert_eq!(
            cache_file_name(CachedPhotoKind::Original, chat, id, "png"),
            "71de15d2d60df54f83b9b734a3a76f3ae54fb4ed88e3ac0a9202bacfb0b45da1.png"
        );
        assert_eq!(
            cache_file_name(CachedPhotoKind::Original, chat, id, "webp"),
            "71de15d2d60df54f83b9b734a3a76f3ae54fb4ed88e3ac0a9202bacfb0b45da1.webp"
        );
    }

    #[test]
    fn only_fixed_image_mime_extensions_are_accepted() {
        assert_eq!(image_extension("image/jpeg"), Some("jpg"));
        assert_eq!(image_extension(" IMAGE/PNG ; charset=binary"), Some("png"));
        assert_eq!(image_extension("image/webp"), Some("webp"));
        for mime in [
            "image/gif",
            "image/svg+xml",
            "application/pdf",
            "../image/jpeg",
            "image/jpeg\0.png",
            "",
        ] {
            assert_eq!(image_extension(mime), None, "{mime}");
        }
        let jid = "120363000000000000@g.us";
        assert!(validate_photo_target(jid, "ABC123", "image/jpeg").is_ok());
        assert!(validate_photo_target("otro@invalido", "ABC123", "image/jpeg").is_err());
        assert!(validate_photo_target(jid, "", "image/jpeg").is_err());
        assert!(validate_photo_target(jid, &"x".repeat(257), "image/jpeg").is_err());
        assert!(validate_photo_target(jid, "ABC123", "image/gif").is_err());
        let error = validate_photo_target(jid, "ABC123", "image/gif").unwrap_err();
        assert!(!error.to_string().contains(jid));
        assert!(!error.to_string().contains("ABC123"));
    }

    #[test]
    fn finds_preview_first_then_original_up_to_the_size_limit_without_touching_mtime() {
        let jid = "120363000000000000@g.us";
        let id = "ABCDEF0123456789";
        let root = std::env::temp_dir().join(format!("kiub-export-test-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&root).expect("carpeta temporal");
        let root = root.canonicalize().expect("ruta canonica");
        assert_eq!(find_cached_photo(&root, jid, id, "jpg"), None);

        let original = root.join(cache_file_name(CachedPhotoKind::Original, jid, id, "jpg"));
        fs::write(&original, b"original").expect("original sintetico");
        let before = fs::metadata(&original).and_then(|m| m.modified());
        let (found_path, found_kind) =
            find_cached_photo(&root, jid, id, "jpg").expect("original encontrado");
        assert_eq!(found_path, original);
        assert_eq!(found_kind, CachedPhotoKind::Original);
        let after = fs::metadata(&original).and_then(|m| m.modified());
        // La fecha de modificación (la que usa el LRU) no cambia al consultar.
        assert_eq!(before.as_ref().ok(), after.as_ref().ok());
        if let (Ok(b), Ok(a)) = (&before, &after) {
            assert_eq!(b, a);
        }

        let preview = root.join(cache_file_name(CachedPhotoKind::Preview, jid, id, "jpg"));
        fs::write(&preview, b"preview").expect("preview sintetica");
        assert_eq!(
            find_cached_photo(&root, jid, id, "jpg"),
            Some((preview.clone(), CachedPhotoKind::Preview))
        );

        // Un original de más de 15 MiB no sirve si no hay vista previa.
        let big_id = "BIG123";
        let big = root.join(cache_file_name(
            CachedPhotoKind::Original,
            jid,
            big_id,
            "jpg",
        ));
        let file = fs::File::create(&big).expect("archivo grande");
        file.set_len(MAX_ORIGINAL_BYTES + 1).expect("tamano");
        assert_eq!(find_cached_photo(&root, jid, big_id, "jpg"), None);

        // Borrar a mitad simplemente devuelve None (la interfaz usa la miniatura).
        fs::remove_file(&original).expect("borrar");
        fs::remove_file(&preview).expect("borrar preview");
        assert_eq!(find_cached_photo(&root, jid, id, "jpg"), None);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn asset_url_encodes_the_path_like_wa_media() {
        let url = asset_file_url(Path::new("/tmp/wa-media/Canción ñandú.jpg")).expect("url");
        let expected = format!(
            "{}/%2Ftmp%2Fwa-media%2FCanci%C3%B3n%20%C3%B1and%C3%BA.jpg",
            asset_origin()
        );
        assert_eq!(url, expected);
    }
}
