//! Envíos ricos (encuestas, ubicación, contactos y stickers) y apertura de mapas.
//!
//! Todas las reglas se validan aquí y otra vez en el sidecar. Las rutas elegidas
//! por diálogos nativos nunca salen de Rust: solo se usan para copiarlas a una
//! carpeta privada antes de validarlas o enviarlas.
use super::wa::{authorize, request};
use super::wa_outgoing_rules as rules;
use crate::services::wa_protocol::valid_writable_chat_jid;
use crate::utils::error::{AppError, AppResult};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    fs,
    io::{Read, Write},
    path::{Component, Path},
};
use tauri::{AppHandle, Webview};
use tauri_plugin_opener::OpenerExt;

/// Error genérico sin datos de entrada, rutas ni contenido.
pub(super) fn invalid() -> AppError {
    AppError::InvalidInput("Parámetros inválidos".into())
}

/// UUID canónico en minúsculas, igual que el que genera el frontend.
pub(super) fn valid_uuid(value: &str) -> bool {
    uuid::Uuid::parse_str(value).is_ok_and(|id| id.to_string() == value)
}

/// Identificador opaco acotado de mensaje o de estado.
pub(super) fn valid_id(value: &str) -> bool {
    !value.is_empty() && value.len() <= 256
}

/// Respuesta opcional de cita (null o identificador acotado).
pub(super) fn valid_reply(reply: &Option<String>) -> bool {
    reply.as_deref().is_none_or(valid_id)
}

/// Ejecuta una orden del puente autorizando antes y después de la espera.
pub(super) async fn execute(
    window: &Webview,
    app: &AppHandle,
    cmd: &'static str,
    args: Value,
) -> AppResult<Value> {
    authorize(window, app)?;
    let result = request(app.clone(), cmd, args).await;
    authorize(window, app)?;
    result
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SendPollParams {
    chat_jid: String,
    client_id: String,
    question: String,
    options: Vec<String>,
    multiple: bool,
    reply_to: Option<String>,
}

impl SendPollParams {
    fn valid(&self) -> bool {
        valid_writable_chat_jid(&self.chat_jid)
            && valid_uuid(&self.client_id)
            && rules::valid_poll(&self.question, &self.options)
            && valid_reply(&self.reply_to)
    }

    fn args(&self) -> Value {
        let question = self.question.trim();
        let options: Vec<&str> = self.options.iter().map(|value| value.trim()).collect();
        json!({
            "chat_jid": self.chat_jid,
            "client_id": self.client_id,
            "question": question,
            "options": options,
            "multiple": self.multiple,
            "reply_to": self.reply_to,
        })
    }
}

/// Crea una encuesta en un chat escribible.
#[tauri::command]
pub async fn wa_send_poll(
    window: Webview,
    app: AppHandle,
    params: SendPollParams,
) -> AppResult<Value> {
    authorize(&window, &app)?;
    if !params.valid() {
        return Err(invalid());
    }
    execute(&window, &app, "send_poll", params.args()).await
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct VotePollParams {
    chat_jid: String,
    message_id: String,
    options: Vec<u8>,
}

impl VotePollParams {
    fn valid(&self) -> bool {
        valid_writable_chat_jid(&self.chat_jid)
            && valid_id(&self.message_id)
            && rules::valid_vote(&self.options)
    }
}

/// Vota o retira el voto en una encuesta (los índices vacíos lo retiran).
#[tauri::command]
pub async fn wa_vote_poll(
    window: Webview,
    app: AppHandle,
    params: VotePollParams,
) -> AppResult<Value> {
    authorize(&window, &app)?;
    if !params.valid() {
        return Err(invalid());
    }
    let args = json!({
        "chat_jid": params.chat_jid,
        "message_id": params.message_id,
        "options": params.options,
    });
    execute(&window, &app, "vote_poll", args).await
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SendLocationParams {
    chat_jid: String,
    client_id: String,
    latitude: f64,
    longitude: f64,
    name: Option<String>,
    reply_to: Option<String>,
}

impl SendLocationParams {
    fn valid(&self) -> bool {
        valid_writable_chat_jid(&self.chat_jid)
            && valid_uuid(&self.client_id)
            && rules::valid_location(self.latitude, self.longitude, self.name.as_deref())
            && valid_reply(&self.reply_to)
    }
}

/// Comparte una ubicación con nombre opcional; nunca se envía URL ni miniatura.
#[tauri::command]
pub async fn wa_send_location(
    window: Webview,
    app: AppHandle,
    params: SendLocationParams,
) -> AppResult<Value> {
    authorize(&window, &app)?;
    if !params.valid() {
        return Err(invalid());
    }
    let name = params
        .name
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let args = json!({
        "chat_jid": params.chat_jid,
        "client_id": params.client_id,
        "latitude": params.latitude,
        "longitude": params.longitude,
        "name": name,
        "reply_to": params.reply_to,
    });
    execute(&window, &app, "send_location", args).await
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct OpenLocationParams {
    latitude: f64,
    longitude: f64,
}

/// Abre en el navegador del sistema el mapa de unas coordenadas. La URL se
/// construye aquí desde los números; la interfaz no puede pasar una URL.
#[tauri::command]
pub async fn wa_open_location(
    window: Webview,
    app: AppHandle,
    params: OpenLocationParams,
) -> AppResult<()> {
    authorize(&window, &app)?;
    let url = rules::maps_url(params.latitude, params.longitude).ok_or_else(invalid)?;
    let opened = app
        .opener()
        .open_url(url, None::<&str>)
        .map_err(|_| AppError::Internal("No se pudo abrir el mapa".into()));
    authorize(&window, &app)?;
    opened
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ContactsPreviewParams {
    jids: Vec<String>,
}

/// Vista previa de los números que se compartirían de cada persona.
#[tauri::command]
pub async fn wa_contacts_preview(
    window: Webview,
    app: AppHandle,
    params: ContactsPreviewParams,
) -> AppResult<Value> {
    authorize(&window, &app)?;
    if !rules::valid_contact_jids(&params.jids) {
        return Err(invalid());
    }
    execute(
        &window,
        &app,
        "contacts_preview",
        json!({"jids": params.jids}),
    )
    .await
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SendContactsParams {
    chat_jid: String,
    client_id: String,
    jids: Vec<String>,
    reply_to: Option<String>,
}

impl SendContactsParams {
    fn valid(&self) -> bool {
        valid_writable_chat_jid(&self.chat_jid)
            && valid_uuid(&self.client_id)
            && rules::valid_contact_jids(&self.jids)
            && valid_reply(&self.reply_to)
    }
}

/// Envía de 1 a 10 contactos como tarjetas; la vCard la construye el sidecar.
#[tauri::command]
pub async fn wa_send_contacts(
    window: Webview,
    app: AppHandle,
    params: SendContactsParams,
) -> AppResult<Value> {
    authorize(&window, &app)?;
    if !params.valid() {
        return Err(invalid());
    }
    let args = json!({
        "chat_jid": params.chat_jid,
        "client_id": params.client_id,
        "jids": params.jids,
        "reply_to": params.reply_to,
    });
    execute(&window, &app, "send_contacts", args).await
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SendStickerParams {
    chat_jid: String,
    client_id: String,
    sticker_id: String,
    reply_to: Option<String>,
}

impl SendStickerParams {
    fn valid(&self) -> bool {
        valid_writable_chat_jid(&self.chat_jid)
            && valid_uuid(&self.client_id)
            && rules::valid_sticker_id(&self.sticker_id)
            && valid_reply(&self.reply_to)
    }
}

/// Envía un sticker de la biblioteca local a un chat escribible.
#[tauri::command]
pub async fn wa_send_sticker(
    window: Webview,
    app: AppHandle,
    params: SendStickerParams,
) -> AppResult<Value> {
    authorize(&window, &app)?;
    if !params.valid() {
        return Err(invalid());
    }
    let args = json!({
        "chat_jid": params.chat_jid,
        "client_id": params.client_id,
        "sticker_id": params.sticker_id,
        "reply_to": params.reply_to,
    });
    execute(&window, &app, "send_sticker", args).await
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RetryMessageParams {
    chat_jid: String,
    client_id: String,
}

impl RetryMessageParams {
    fn valid(&self) -> bool {
        valid_writable_chat_jid(&self.chat_jid) && valid_uuid(&self.client_id)
    }
}

/// Reintenta un envío propio fallido de los tipos ricos con el mismo `client_id`.
#[tauri::command]
pub async fn wa_retry_message(
    window: Webview,
    app: AppHandle,
    params: RetryMessageParams,
) -> AppResult<Value> {
    authorize(&window, &app)?;
    if !params.valid() {
        return Err(invalid());
    }
    let args = json!({"chat_jid": params.chat_jid, "client_id": params.client_id});
    execute(&window, &app, "retry_message", args).await
}

/// Origen del protocolo de assets, igual que `convertFileSrc` de Tauri.
fn asset_origin() -> &'static str {
    if cfg!(any(windows, target_os = "android")) {
        "http://asset.localhost"
    } else {
        "asset://localhost"
    }
}

/// Codifica una ruta como `encodeURIComponent`, igual que `wa_media`.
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

/// URL del protocolo de assets para una copia privada ya comprobada.
pub(super) fn asset_file_url(path: &Path) -> AppResult<String> {
    let path = path.to_str().ok_or_else(invalid)?;
    Ok(format!("{}/{}", asset_origin(), encode_asset_path(path)))
}

/// Crea (o comprueba) una carpeta privada `0700` sin atravesar enlaces.
pub(super) fn ensure_private_root(root: &Path) -> AppResult<()> {
    if let Some(parent) = root.parent() {
        crate::services::cache::ensure_private_dir(parent)?;
    }
    if let Ok(metadata) = fs::symlink_metadata(root) {
        if metadata.file_type().is_symlink() || !metadata.is_dir() {
            return Err(invalid());
        }
    }
    crate::services::cache::ensure_private_dir(root)?;
    Ok(())
}

fn checked_source(source: &Path, max_bytes: u64) -> AppResult<u64> {
    if !source.is_absolute() || source.components().any(|c| c == Component::ParentDir) {
        return Err(invalid());
    }
    for ancestor in source.ancestors() {
        let metadata = fs::symlink_metadata(ancestor).map_err(|_| invalid())?;
        if metadata.file_type().is_symlink() && !crate::platform::is_system_path_link(ancestor) {
            return Err(invalid());
        }
    }
    let metadata = fs::metadata(source).map_err(|_| invalid())?;
    if !metadata.is_file() {
        return Err(invalid());
    }
    if metadata.len() == 0 {
        return Err(AppError::MediaUnsupportedFormat);
    }
    if metadata.len() > max_bytes {
        return Err(AppError::MediaTooLarge);
    }
    Ok(metadata.len())
}

/// Copia un archivo elegido por el diálogo nativo a `dest` (`0600`, nuevo) tras
/// comprobar que es un archivo normal, sin enlaces simbólicos y dentro del límite.
/// La validación de formato se hace después sobre la copia, nunca sobre el original.
pub(super) fn copy_private(source: &Path, dest: &Path, max_bytes: u64) -> AppResult<u64> {
    checked_source(source, max_bytes)?;
    let mut read_options = fs::OpenOptions::new();
    read_options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        read_options.custom_flags(libc::O_NOFOLLOW);
    }
    let input = read_options.open(source).map_err(|_| invalid())?;
    let metadata = input.metadata().map_err(|_| invalid())?;
    if !metadata.file_type().is_file() || metadata.len() == 0 {
        return Err(invalid());
    }
    if metadata.len() > max_bytes {
        return Err(AppError::MediaTooLarge);
    }
    let mut write_options = fs::OpenOptions::new();
    write_options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        write_options.mode(0o600);
    }
    let mut output = write_options.open(dest).map_err(|_| invalid())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(dest, fs::Permissions::from_mode(0o600)).map_err(|_| invalid())?;
    }
    let result = (|| -> AppResult<u64> {
        let copied =
            std::io::copy(&mut (&input).take(max_bytes + 1), &mut output).map_err(|_| invalid())?;
        if copied > max_bytes {
            return Err(AppError::MediaTooLarge);
        }
        output.flush().map_err(|_| invalid())?;
        Ok(copied)
    })();
    if result.is_err() {
        let _ = fs::remove_file(dest);
    }
    result
}

/// Lee como máximo `len` bytes del inicio de una copia privada.
pub(super) fn read_prefix(path: &Path, len: usize) -> AppResult<Vec<u8>> {
    let mut file = fs::File::open(path).map_err(|_| invalid())?;
    let mut buffer = vec![0u8; len];
    let mut read = 0;
    while read < len {
        match file.read(&mut buffer[read..]) {
            Ok(0) => break,
            Ok(count) => read += count,
            Err(_) => return Err(invalid()),
        }
    }
    buffer.truncate(read);
    Ok(buffer)
}
