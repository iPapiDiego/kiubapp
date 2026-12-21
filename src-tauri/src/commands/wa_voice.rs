//! Authorized IPC for native voice recording, with no paths exposed to the UI.
use super::wa::authorize;
use crate::{
    services::{
        lock::LockService,
        voice::{temporary::TemporaryVoice, VoiceService, VoiceStatus},
        wa_protocol::valid_writable_chat_jid,
    },
    utils::error::{AppError, AppResult},
};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager, Webview};

fn error() -> AppError {
    AppError::Internal("No se pudo completar la grabación".into())
}
fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 256
}
fn valid_send(client_id: &str, reply_to: &Option<String>) -> bool {
    uuid::Uuid::parse_str(client_id).is_ok_and(|u| u.to_string() == client_id)
        && reply_to.as_ref().is_none_or(|value| valid_id(value))
}

struct SendGuard {
    app: AppHandle,
    id: u64,
}
impl Drop for SendGuard {
    fn drop(&mut self) {
        self.app.state::<VoiceService>().cancel_session(self.id);
    }
}

/// Start native recording for a writable chat in the unlocked local shell.
#[tauri::command]
pub fn wa_voice_start(window: Webview, app: AppHandle, chat_jid: String) -> AppResult<VoiceStatus> {
    authorize(&window, &app)?;
    if !valid_writable_chat_jid(&chat_jid) {
        return Err(AppError::InvalidInput("Chat inválido".into()));
    }
    app.state::<LockService>().with_lock_state(|locked| {
        if locked {
            return Err(AppError::LockError);
        }
        app.state::<VoiceService>()
            .start(chat_jid)
            .map_err(|_| error())
    })?
}
/// Pause the active recording.
#[tauri::command]
pub fn wa_voice_pause(window: Webview, app: AppHandle) -> AppResult<VoiceStatus> {
    authorize(&window, &app)?;
    app.state::<VoiceService>().pause().map_err(|_| error())
}
/// Resume a paused recording before the duration limit.
#[tauri::command]
pub fn wa_voice_resume(window: Webview, app: AppHandle) -> AppResult<VoiceStatus> {
    authorize(&window, &app)?;
    app.state::<VoiceService>().resume().map_err(|_| error())
}
/// Discard the current recording and release its native source.
#[tauri::command]
pub fn wa_voice_cancel(window: Webview, app: AppHandle) -> AppResult<VoiceStatus> {
    authorize(&window, &app)?;
    let service = app.state::<VoiceService>();
    service.cancel();
    service.status().map_err(|_| error())
}
/// Return the current recorder status.
#[tauri::command]
pub fn wa_voice_status(window: Webview, app: AppHandle) -> AppResult<VoiceStatus> {
    authorize(&window, &app)?;
    app.state::<VoiceService>().status().map_err(|_| error())
}
/// Finish recording and send a voice note to its fixed chat.
#[tauri::command]
pub async fn wa_voice_send(
    window: Webview,
    app: AppHandle,
    client_id: String,
    reply_to: Option<String>,
) -> AppResult<Value> {
    authorize(&window, &app)?;
    if !valid_send(&client_id, &reply_to) {
        app.state::<VoiceService>().cancel();
        return Err(AppError::InvalidInput("Identificador inválido".into()));
    }
    let pending = app
        .state::<VoiceService>()
        .begin_finish()
        .map_err(|_| error())?;
    let id = pending.id;
    let _guard = SendGuard {
        app: app.clone(),
        id,
    };
    let finish_app = app.clone();
    let (_, chat, voice) = tauri::async_runtime::spawn_blocking(move || {
        finish_app.state::<VoiceService>().finish_pending(pending)
    })
    .await
    .map_err(|_| error())?
    .map_err(|_| error())?;
    // From here the send runs in the background to its fixed chat: locking,
    // hiding or changing chat must not interrupt it; only explicit cancel,
    // logout or exiting the app does.
    let result = async {
        let base = app.path().app_data_dir().map_err(|_| error())?;
        let temporary = TemporaryVoice::create(&base, &voice.bytes)?;
        app.state::<VoiceService>()
            .register_temporary(id, temporary.path().to_path_buf())
            .map_err(|_| error())?;
        let path = temporary.path().to_str().ok_or_else(error)?;
        let seconds = voice.samples.div_ceil(48_000);
        super::wa::request(
            app.clone(),
            "send_voice",
            json!({"chat_jid":chat,"path":path,"client_id":client_id,"reply_to":reply_to,"seconds":seconds,"waveform":voice.waveform}),
        )
        .await
    }
    .await;
    app.state::<VoiceService>().sent(id);
    result
}

#[cfg(test)]
#[path = "wa_voice_tests.rs"]
mod tests;
