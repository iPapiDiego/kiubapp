//! Lectura nativa del portapapeles para pegar imágenes en el chat.
//!
//! El contenido se valida y se guarda en la caché privada desde Rust: los bytes
//! nunca cruzan la IPC. La lectura solo se pide desde el gesto de pegar.
use super::super::staging::{DropState, Item};
use super::*;
#[cfg(target_os = "macos")]
use crate::services::cache::ensure_private_dir;
#[cfg(any(target_os = "macos", test))]
use std::fs;
#[cfg(any(target_os = "linux", test))]
use std::time::Duration;
use std::{borrow::Cow, path::Path};

#[path = "wa_paste_clipboard.rs"]
mod clipboard;

/// Lee el portapapeles en el hilo principal sin bloquear la IPC.
pub(super) async fn read_clipboard(app: &AppHandle) -> ClipboardRead {
    clipboard::read_clipboard(app).await
}

/// Límite de las fotos pegadas (64 MiB), igual que en el resto de adjuntos.
pub(super) const MAX_PASTE_BYTES: u64 = 64 * 1024 * 1024;
/// TIFF sin comprimir (p. ej. capturas 6K de ~81 MB) antes de convertirlo a PNG.
#[cfg(any(target_os = "macos", test))]
pub(super) const MAX_TIFF_BYTES: u64 = 256 * 1024 * 1024;
/// Lado máximo admitido para evitar imágenes desorbitadas.
const MAX_IMAGE_SIDE: u32 = 12_000;
/// Píxeles máximos admitidos (permite fotos de móvil de 48 MP).
const MAX_IMAGE_PIXELS: u64 = 50_000_000;

/// Formato real de la imagen validada.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum ImageFormat {
    Png,
    Jpeg,
    Webp,
}

impl ImageFormat {
    pub(super) fn mime(self) -> &'static str {
        match self {
            Self::Png => "image/png",
            Self::Jpeg => "image/jpeg",
            Self::Webp => "image/webp",
        }
    }

    pub(super) fn extension(self) -> &'static str {
        match self {
            Self::Png => "png",
            Self::Jpeg => "jpg",
            Self::Webp => "webp",
        }
    }
}

/// Rutas locales extraídas del portapapeles; `invalid` cuenta no `file://` locales.
pub(super) struct ClipboardFiles {
    pub(super) paths: Vec<PathBuf>,
    pub(super) invalid: usize,
}

/// Resultado de leer el portapapeles en el hilo principal.
pub(super) enum ClipboardRead {
    None,
    TooLarge,
    Text(String),
    Files(ClipboardFiles),
    Bytes(Vec<u8>),
}

/// Fallo al preparar la imagen pegada; los rechazos conservan su motivo tipado.
#[derive(Debug)]
pub(super) enum PasteError {
    Rejected(AttachmentProblem),
    Failed,
}

#[cfg(any(target_os = "linux", test))]
pub(super) const CLIPBOARD_TIMEOUT: Duration = Duration::from_secs(5);

/// Petición concreta al portapapeles de GTK.
#[cfg(any(target_os = "linux", test))]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum ClipboardRequest {
    GnomeFiles,
    UriList,
    Text,
    Image(&'static str),
}

/// Longitud anunciada por `SelectionData` antes de copiar sus bytes.
#[cfg(any(target_os = "linux", test))]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum SelectionLength {
    Empty,
    TooLarge,
    Bytes(usize),
}

/// Plan de peticiones en orden: archivos, texto y después imagen, solo con los
/// tipos que el portapapeles anuncia en TARGETS.
#[cfg(any(target_os = "linux", test))]
pub(super) fn clipboard_plan(targets: &[String]) -> Vec<ClipboardRequest> {
    let has = |name: &str| {
        targets
            .iter()
            .any(|target| target.eq_ignore_ascii_case(name))
    };
    let mut plan = Vec::new();
    if has("x-special/gnome-copied-files") {
        plan.push(ClipboardRequest::GnomeFiles);
    }
    if has("text/uri-list") {
        plan.push(ClipboardRequest::UriList);
    }
    if targets.iter().any(|target| is_text_target(target)) {
        plan.push(ClipboardRequest::Text);
    }
    for mime in ["image/png", "image/jpeg", "image/webp"] {
        if has(mime) {
            plan.push(ClipboardRequest::Image(mime));
        }
    }
    plan
}

#[cfg(any(target_os = "linux", test))]
fn is_text_target(name: &str) -> bool {
    const TEXT_TARGETS: &[&str] = &["UTF8_STRING", "STRING", "TEXT", "COMPOUND_TEXT"];
    name.to_ascii_lowercase().starts_with("text/plain")
        || TEXT_TARGETS
            .iter()
            .any(|known| known.eq_ignore_ascii_case(name))
}

#[cfg(any(target_os = "linux", test))]
pub(super) fn selection_length(length: i32, limit: u64) -> SelectionLength {
    if length <= 0 {
        return SelectionLength::Empty;
    }
    if length as u64 > limit {
        return SelectionLength::TooLarge;
    }
    SelectionLength::Bytes(length as usize)
}

/// Resultado cuando vence el plazo de lectura: `wa_paste_attachment` convierte
/// un lote `Files` con una ruta relativa no válida en el error de IPC de pegado,
/// así la interfaz muestra su aviso en vez de quedarse en silencio.
#[cfg(any(target_os = "linux", test))]
pub(super) fn timeout_read() -> ClipboardRead {
    ClipboardRead::Files(ClipboardFiles {
        paths: vec![PathBuf::from("")],
        invalid: 0,
    })
}

/// Solo se puede pegar en el chat activo y escribible y en su lote actual.
pub(super) fn paste_scope_valid(state: &DropState, chat_jid: &str, batch_id: Option<&str>) -> bool {
    valid_writable_chat_jid(chat_jid)
        && state.active
        && state.chat.as_deref() == Some(chat_jid)
        && batch_id.is_none_or(|id| state.batch_id.as_deref() == Some(id))
}

/// Prepara la imagen (convierte TIFF en macOS) y la guarda como copia privada.
pub(super) fn prepare_image(bytes: &[u8], root: Option<&Path>) -> Result<Item, PasteError> {
    let normalized = normalized(bytes).map_err(PasteError::Rejected)?;
    let format = validate_image(&normalized).map_err(PasteError::Rejected)?;
    let root = root.ok_or(PasteError::Failed)?;
    Item::from_pasted(&normalized, format.extension(), format.mime(), root)
        .ok_or(PasteError::Failed)
}

pub(super) fn too_large() -> Vec<RejectedAttachment> {
    AttachmentProblem::TooLarge(64)
        .rejected()
        .into_iter()
        .collect()
}

/// Respuesta con el lote vigente si no cambió mientras se leía el portapapeles.
pub(super) fn reply(
    app: &AppHandle,
    rev: u64,
    rejected: Vec<RejectedAttachment>,
    selected: usize,
) -> Value {
    let files = app.state::<DroppedFiles>();
    let state = files.lock();
    let list = if state.batch_rev == rev {
        state.list()
    } else {
        Vec::new()
    };
    json!({"files": list, "rejected": rejected, "selected": selected})
}

pub(super) fn empty() -> Value {
    json!({"files": [], "rejected": [], "selected": 0})
}

/// Respuesta cuando la imagen no existía pero sí había texto que rescatar.
pub(super) fn text_reply(text: String) -> Value {
    json!({"files": [], "rejected": [], "selected": 0, "text": text})
}

/// El límite de memoria ampliado solo se aplica al TIFF antes de convertirlo.
#[cfg(any(target_os = "macos", test))]
pub(super) fn tiff_input_allowed(len: u64) -> bool {
    len <= MAX_TIFF_BYTES
}

/// Firmas de TIFF clásico y BigTIFF; macOS los convierte antes de validar.
pub(super) fn is_tiff(bytes: &[u8]) -> bool {
    bytes.starts_with(b"II*\0")
        || bytes.starts_with(b"MM\0*")
        || bytes.starts_with(b"II+\0")
        || bytes.starts_with(b"MM\0+")
}

#[cfg(target_os = "macos")]
fn normalized(bytes: &[u8]) -> Result<Cow<'_, [u8]>, AttachmentProblem> {
    if !is_tiff(bytes) {
        return Ok(Cow::Borrowed(bytes));
    }
    if !tiff_input_allowed(bytes.len() as u64) {
        return Err(AttachmentProblem::TooLarge(64));
    }
    convert_tiff(bytes).map(Cow::Owned)
}

#[cfg(not(target_os = "macos"))]
fn normalized(bytes: &[u8]) -> Result<Cow<'_, [u8]>, AttachmentProblem> {
    if is_tiff(bytes) {
        return Err(AttachmentProblem::UnsupportedFormat);
    }
    Ok(Cow::Borrowed(bytes))
}

#[cfg(target_os = "macos")]
fn convert_tiff(bytes: &[u8]) -> Result<Vec<u8>, AttachmentProblem> {
    use std::process::{Command, Stdio};

    struct Cleanup(PathBuf);

    impl Drop for Cleanup {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn rejected() -> AttachmentProblem {
        AttachmentProblem::UnsupportedFormat
    }

    let dir = std::env::temp_dir().join(format!("wa-paste-{}", uuid::Uuid::new_v4()));
    ensure_private_dir(&dir).map_err(|_| rejected())?;
    let _cleanup = Cleanup(dir.clone());
    let input = dir.join("source.tiff");
    let output = dir.join("source.png");
    write_private(&input, bytes).ok_or_else(rejected)?;
    let status = Command::new("/usr/bin/sips")
        .args(["-s", "format", "png"])
        .arg(&input)
        .arg("--out")
        .arg(&output)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map_err(|_| rejected())?;
    if !status.success() {
        return Err(rejected());
    }
    let size = fs::metadata(&output).map_err(|_| rejected())?.len();
    if size > MAX_PASTE_BYTES {
        return Err(AttachmentProblem::TooLarge(64));
    }
    fs::read(&output).map_err(|_| rejected())
}

#[cfg(target_os = "macos")]
fn write_private(path: &Path, bytes: &[u8]) -> Option<()> {
    use std::io::Write;

    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(path).ok()?;
    file.write_all(bytes).ok()?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o600)).ok()?;
    }
    Some(())
}

/// Valida el contenido real (PNG, JPEG o WebP) y que sus dimensiones sean razonables.
pub(super) fn validate_image(bytes: &[u8]) -> Result<ImageFormat, AttachmentProblem> {
    if bytes.len() as u64 > MAX_PASTE_BYTES {
        return Err(AttachmentProblem::TooLarge(64));
    }
    let (format, width, height) = if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        let dims = png_dimensions(bytes).ok_or(AttachmentProblem::UnsupportedFormat)?;
        (ImageFormat::Png, dims.0, dims.1)
    } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        let dims = jpeg_dimensions(bytes).ok_or(AttachmentProblem::UnsupportedFormat)?;
        (ImageFormat::Jpeg, dims.0, dims.1)
    } else if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        let dims = webp_dimensions(bytes).ok_or(AttachmentProblem::UnsupportedFormat)?;
        (ImageFormat::Webp, dims.0, dims.1)
    } else {
        return Err(AttachmentProblem::UnsupportedFormat);
    };
    if width == 0
        || height == 0
        || width > MAX_IMAGE_SIDE
        || height > MAX_IMAGE_SIDE
        || u64::from(width) * u64::from(height) > MAX_IMAGE_PIXELS
    {
        return Err(AttachmentProblem::UnsupportedFormat);
    }
    Ok(format)
}

fn png_dimensions(bytes: &[u8]) -> Option<(u32, u32)> {
    if bytes.len() < 33 || &bytes[8..16] != b"\x00\x00\x00\rIHDR" {
        return None;
    }
    Some((be_u32(bytes, 16)?, be_u32(bytes, 20)?))
}

fn jpeg_dimensions(bytes: &[u8]) -> Option<(u32, u32)> {
    let mut at = 2usize;
    while at < bytes.len() {
        if *bytes.get(at)? != 0xFF {
            return None;
        }
        while bytes.get(at) == Some(&0xFF) {
            at += 1;
        }
        let marker = *bytes.get(at)?;
        at += 1;
        if marker == 0xD9 || marker == 0xDA {
            return None;
        }
        if marker == 0x01 || (0xD0..=0xD7).contains(&marker) {
            continue;
        }
        let len = usize::from(be_u16(bytes, at)?);
        if len < 2 || at.checked_add(len)? > bytes.len() {
            return None;
        }
        let sof = matches!(
            marker,
            0xC0..=0xC3 | 0xC5..=0xC7 | 0xC9..=0xCB | 0xCD..=0xCF
        );
        if sof {
            if len < 7 {
                return None;
            }
            let precision = *bytes.get(at + 2)?;
            if !(2..=16).contains(&precision) {
                return None;
            }
            let height = u32::from(be_u16(bytes, at + 3)?);
            let width = u32::from(be_u16(bytes, at + 5)?);
            return Some((width, height));
        }
        at += len;
    }
    None
}

fn webp_dimensions(bytes: &[u8]) -> Option<(u32, u32)> {
    let riff_size = le_u32(bytes, 4)? as usize;
    if riff_size < 12 {
        return None;
    }
    let end = riff_size.checked_add(8)?;
    if end > bytes.len() {
        return None;
    }
    let mut at = 12usize;
    while at + 8 <= end {
        let id = bytes.get(at..at + 4)?;
        let size = le_u32(bytes, at + 4)? as usize;
        let start = at + 8;
        let finish = start.checked_add(size)?;
        if finish > end {
            return None;
        }
        let data = bytes.get(start..finish)?;
        let dimensions = match id {
            b"VP8 " => vp8_dimensions(data),
            b"VP8L" => vp8l_dimensions(data),
            b"VP8X" => vp8x_dimensions(data),
            _ => None,
        };
        if dimensions.is_some() {
            return dimensions;
        }
        at = finish + (size & 1);
    }
    None
}

fn vp8_dimensions(data: &[u8]) -> Option<(u32, u32)> {
    if data.len() < 10 || data.get(3..6)? != b"\x9d\x01\x2a".as_slice() {
        return None;
    }
    let width = u32::from(le_u16(data, 6)? & 0x3FFF);
    let height = u32::from(le_u16(data, 8)? & 0x3FFF);
    Some((width, height))
}

fn vp8l_dimensions(data: &[u8]) -> Option<(u32, u32)> {
    if data.len() < 5 || data[0] != 0x2F {
        return None;
    }
    let bits = le_u32(data, 1)?;
    Some(((bits & 0x3FFF) + 1, ((bits >> 14) & 0x3FFF) + 1))
}

fn vp8x_dimensions(data: &[u8]) -> Option<(u32, u32)> {
    if data.len() < 10 {
        return None;
    }
    let width = u32::from_le_bytes([data[4], data[5], data[6], 0]) & 0x00FF_FFFF;
    let height = u32::from_le_bytes([data[7], data[8], data[9], 0]) & 0x00FF_FFFF;
    Some((width + 1, height + 1))
}

fn be_u16(bytes: &[u8], at: usize) -> Option<u16> {
    Some(u16::from_be_bytes([*bytes.get(at)?, *bytes.get(at + 1)?]))
}

fn be_u32(bytes: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_be_bytes([
        *bytes.get(at)?,
        *bytes.get(at + 1)?,
        *bytes.get(at + 2)?,
        *bytes.get(at + 3)?,
    ]))
}

fn le_u16(bytes: &[u8], at: usize) -> Option<u16> {
    Some(u16::from_le_bytes([*bytes.get(at)?, *bytes.get(at + 1)?]))
}

fn le_u32(bytes: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_le_bytes([
        *bytes.get(at)?,
        *bytes.get(at + 1)?,
        *bytes.get(at + 2)?,
        *bytes.get(at + 3)?,
    ]))
}

#[cfg(test)]
#[path = "wa_paste_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "wa_paste_files_tests.rs"]
mod files_tests;

#[cfg(test)]
#[path = "wa_paste_linux_tests.rs"]
mod linux_tests;
