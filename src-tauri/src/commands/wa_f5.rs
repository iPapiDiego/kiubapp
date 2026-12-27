//! Contratos y confirmaciones para perfil, estados, comunidades y llamadas.
use crate::services::notifications::NotificationService;
use crate::{
    commands::{
        wa::{authorize, request},
        wa_chat::with_receipts,
    },
    services::wa_protocol::{valid_chat_jid, valid_writable_chat_jid},
    utils::error::{AppError, AppResult},
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager, Webview};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
#[cfg(not(target_os = "macos"))]
use tauri_plugin_opener::OpenerExt;
fn invalid() -> AppError {
    AppError::InvalidInput("Parámetros inválidos".into())
}
fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 256
}
fn valid_uuid(v: &str) -> bool {
    uuid::Uuid::parse_str(v).is_ok_and(|u| u.to_string() == v)
}
fn color(v: &str) -> bool {
    v.len() == 7 && v.starts_with('#') && v.as_bytes()[1..].iter().all(u8::is_ascii_hexdigit)
}
async fn run(
    window: &Webview,
    app: &AppHandle,
    cmd: &'static str,
    args: Value,
) -> AppResult<Value> {
    authorize(window, app)?;
    let out = request(app.clone(), cmd, args).await?;
    authorize(window, app)?;
    Ok(out)
}
async fn confirm(window: &Webview, app: &AppHandle, prompt: &str) -> AppResult<bool> {
    authorize(window, app)?;
    let (send, recv) = std::sync::mpsc::channel();
    app.dialog()
        .message(prompt)
        .title("Confirmar acción")
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancel)
        .show(move |ok| {
            let _ = send.send(ok);
        });
    let confirmed = tauri::async_runtime::spawn_blocking(move || recv.recv().unwrap_or(false))
        .await
        .map_err(|_| invalid())?;
    authorize(window, app)?;
    Ok(confirmed)
}
#[tauri::command]
pub async fn wa_profile_get(window: Webview, app: AppHandle) -> AppResult<Value> {
    run(&window, &app, "profile_get", json!({})).await
}
#[tauri::command]
pub async fn wa_profile_set_name(
    window: Webview,
    app: AppHandle,
    name: String,
) -> AppResult<Option<Value>> {
    if !(1..=25).contains(&name.chars().count()) {
        return Err(invalid());
    };
    if !confirm(&window, &app, "¿Cambiar tu nombre visible en WhatsApp?").await? {
        return Ok(None);
    };
    Ok(Some(
        run(&window, &app, "profile_set_name", json!({"name":name})).await?,
    ))
}
#[tauri::command]
pub async fn wa_profile_set_about(
    window: Webview,
    app: AppHandle,
    about: String,
) -> AppResult<Option<Value>> {
    if about.chars().count() > 139 {
        return Err(invalid());
    };
    if !confirm(
        &window,
        &app,
        "¿Cambiar tu información de perfil en WhatsApp?",
    )
    .await?
    {
        return Ok(None);
    };
    Ok(Some(
        run(&window, &app, "profile_set_about", json!({"about":about})).await?,
    ))
}
#[tauri::command]
pub async fn wa_profile_qr(window: Webview, app: AppHandle) -> AppResult<Value> {
    run(&window, &app, "profile_qr", json!({})).await
}
#[tauri::command]
pub async fn wa_profile_qr_revoke(window: Webview, app: AppHandle) -> AppResult<Option<Value>> {
    if !confirm(
        &window,
        &app,
        "¿Revocar tu código de contacto y generar otro?",
    )
    .await?
    {
        return Ok(None);
    };
    Ok(Some(
        run(&window, &app, "profile_qr_revoke", json!({})).await?,
    ))
}
#[tauri::command]
pub async fn wa_pick_profile_photo(window: Webview, app: AppHandle) -> AppResult<Value> {
    run(&window, &app, "profile_set_photo", json!({})).await
}
#[tauri::command]
pub async fn wa_statuses_list(window: Webview, app: AppHandle) -> AppResult<Value> {
    run(&window, &app, "statuses_list", json!({})).await
}
#[tauri::command]
pub async fn wa_status_seen(
    window: Webview,
    app: AppHandle,
    jid: String,
    id: String,
    read_receipts: Option<bool>,
) -> AppResult<Value> {
    if !valid_chat_jid(&jid) || !valid_id(&id) {
        return Err(invalid());
    };
    let args = with_receipts(json!({"jid":jid,"id":id}), read_receipts);
    run(&window, &app, "status_seen", args).await
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StatusReply {
    jid: String,
    id: String,
    text: String,
    client_id: String,
}
impl StatusReply {
    fn valid(&self) -> bool {
        valid_writable_chat_jid(&self.jid)
            && valid_id(&self.id)
            && (1..=65536).contains(&self.text.chars().count())
            && valid_uuid(&self.client_id)
    }
}
#[tauri::command]
pub async fn wa_status_reply(
    window: Webview,
    app: AppHandle,
    params: StatusReply,
) -> AppResult<Value> {
    if !params.valid() {
        return Err(invalid());
    };
    run(&window, &app, "status_reply", json!(params)).await
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StatusPost {
    text: String,
    background: String,
    client_id: String,
}
impl StatusPost {
    fn valid(&self) -> bool {
        (1..=700).contains(&self.text.chars().count())
            && color(&self.background)
            && valid_uuid(&self.client_id)
    }
}
#[tauri::command]
pub async fn wa_status_post_text(
    window: Webview,
    app: AppHandle,
    params: StatusPost,
) -> AppResult<Option<Value>> {
    if !params.valid() {
        return Err(invalid());
    };
    if !confirm(&window, &app, "¿Publicar este estado en WhatsApp?").await? {
        return Ok(None);
    };
    Ok(Some(
        run(&window, &app, "status_post_text", json!(params)).await?,
    ))
}
#[tauri::command]
pub async fn wa_communities_list(
    window: Webview,
    app: AppHandle,
    local_only: Option<bool>,
) -> AppResult<Value> {
    let mut args = json!({});
    if let Some(local_only) = local_only {
        args["local_only"] = json!(local_only);
    }
    run(&window, &app, "communities_list", args).await
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CallsParams {
    before: Option<String>,
    limit: u16,
}
#[tauri::command]
pub async fn wa_calls_list(
    window: Webview,
    app: AppHandle,
    params: CallsParams,
) -> AppResult<Value> {
    if !(1..=100).contains(&params.limit) || params.before.as_ref().is_some_and(|v| v.len() > 2048)
    {
        return Err(invalid());
    };
    run(&window, &app, "calls_list", json!(params)).await
}
/// Llamadas de una conversación; se pintan aparte de sus mensajes.
#[tauri::command]
pub async fn wa_calls_chat(window: Webview, app: AppHandle, chat_jid: String) -> AppResult<Value> {
    if !valid_chat_jid(&chat_jid) {
        return Err(invalid());
    };
    run(&window, &app, "calls_chat", json!({"jid":chat_jid})).await
}
#[tauri::command]
pub async fn wa_call_reject(window: Webview, app: AppHandle, call_id: String) -> AppResult<Value> {
    if !valid_id(&call_id) {
        return Err(invalid());
    };
    if let Some(service) = app.try_state::<NotificationService>() {
        service.stop_ringing(&call_id);
    }
    run(&window, &app, "call_reject", json!({"call_id":call_id})).await
}
/// Identificador de la app oficial en macOS. La nuestra también se llama
/// WhatsApp.app, así que abrir por nombre podría abrirnos a nosotros mismos.
#[cfg(any(target_os = "macos", test))]
const OFFICIAL_BUNDLE_ID: &str = "net.whatsapp.WhatsApp";

#[cfg(target_os = "macos")]
async fn open_official(_app: &AppHandle) -> AppResult<()> {
    let status = tauri::async_runtime::spawn_blocking(|| {
        std::process::Command::new("/usr/bin/open")
            .args(["-b", OFFICIAL_BUNDLE_ID])
            .stderr(std::process::Stdio::null())
            .status()
    })
    .await
    .map_err(|_| invalid())??;
    if status.success() {
        Ok(())
    } else {
        Err(AppError::OfficialAppMissing)
    }
}

/// Linux no tiene app oficial: se mantiene WhatsApp Web en el navegador.
#[cfg(not(target_os = "macos"))]
async fn open_official(app: &AppHandle) -> AppResult<()> {
    app.opener()
        .open_url("https://web.whatsapp.com/", None::<&str>)
        .map_err(|_| invalid())
}

/// Si el aviso de llamada puede ofrecer la app oficial. En macOS la busca por
/// identificador sin abrirla; en Linux siempre hay WhatsApp Web.
#[tauri::command]
pub async fn wa_official_app_installed(window: Webview) -> AppResult<bool> {
    crate::commands::lock::authorize(&window)?;
    #[cfg(target_os = "macos")]
    {
        Ok(crate::platform::official_app::app_installed(
            OFFICIAL_BUNDLE_ID,
        ))
    }
    #[cfg(not(target_os = "macos"))]
    {
        Ok(true)
    }
}

#[tauri::command]
pub async fn wa_open_official_call(window: Webview, app: AppHandle) -> AppResult<bool> {
    if !confirm(&window, &app, "¿Abrir WhatsApp oficial para llamar?").await? {
        return Ok(false);
    };
    open_official(&app).await?;
    Ok(true)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn limits() {
        let mut p = StatusPost {
            text: "á".repeat(700),
            background: "#123aBc".into(),
            client_id: "550e8400-e29b-41d4-a716-446655440000".into(),
        };
        assert!(p.valid());
        p.text.push('a');
        assert!(!p.valid());
        p.text = "a".into();
        p.background = "javascript".into();
        assert!(!p.valid());
        p.background = "#123456".into();
        p.client_id = "bad".into();
        assert!(!p.valid());
    }
    #[test]
    fn official_app_is_not_ours() {
        let ours = include_str!("../../tauri.conf.json");
        assert!(!ours.contains(&format!("\"{OFFICIAL_BUNDLE_ID}\"")));
    }
    #[test]
    fn status_reply_rejects_channels_and_broadcasts() {
        for jid in ["123@newsletter", "123@broadcast"] {
            let p = StatusReply {
                jid: jid.into(),
                id: "s1".into(),
                text: "hola".into(),
                client_id: "550e8400-e29b-41d4-a716-446655440000".into(),
            };
            assert!(!p.valid());
        }
    }
}
