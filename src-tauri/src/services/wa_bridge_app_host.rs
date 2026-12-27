//! Host de producción del supervisor: emite a la shell y aplica las reacciones de la app.
use super::SupervisorHost;
use serde_json::Value;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager};

pub(super) struct AppHost {
    pub(super) app: AppHandle,
}

impl SupervisorHost for AppHost {
    fn emit(&self, topic: &str, payload: Value) {
        let _ = self.app.emit_to("shell", topic, payload);
    }
    fn ready(&self) {
        let lock = self.app.state::<crate::services::lock::LockService>();
        let _ = lock.with_lock_state(|locked| {
            if locked {
                crate::services::lock::privacy::notify(&self.app);
            }
        });
        let app = self.app.clone();
        std::thread::spawn(move || {
            crate::commands::wa_media::failed::convert_legacy_after_startup(&app);
        });
    }
    fn observe(&self, event: Option<&str>, data: &Value, deliver: &mut dyn FnMut(bool)) {
        if event == Some("state") && data.get("state").and_then(Value::as_str) == Some("logged_out")
        {
            if let Some(failed) = self
                .app
                .try_state::<Arc<crate::services::failed_epochs::FailedEpochs>>()
            {
                failed.inner().purge_account(None);
            }
        }
        let lock = self.app.state::<crate::services::lock::LockService>();
        let _ = lock.with_lock_state(|locked| {
            if let Some(event) = event {
                if event == "state"
                    && data.get("state").and_then(Value::as_str) == Some("connected")
                {
                    if let Some(drafts) = self
                        .app
                        .try_state::<Arc<crate::services::drafts::DraftService>>()
                    {
                        drafts.resume();
                    }
                }
                if event == "state"
                    && matches!(
                        data.get("state").and_then(Value::as_str),
                        Some("unpaired" | "logged_out")
                    )
                {
                    if let Some(drafts) = self
                        .app
                        .try_state::<Arc<crate::services::drafts::DraftService>>()
                    {
                        drafts.reset();
                    }
                    if let Some(voice) =
                        self.app.try_state::<crate::services::voice::VoiceService>()
                    {
                        voice.cancel();
                    }
                    if let Some(files) = self
                        .app
                        .try_state::<crate::commands::wa_media::DroppedFiles>()
                    {
                        files.purge();
                    }
                    if let Some(status) = self
                        .app
                        .try_state::<crate::commands::wa_status_photo::StatusPhotos>()
                    {
                        status.purge();
                    }
                    if let Ok(data_dir) = self.app.path().app_data_dir() {
                        crate::commands::wa_stickers::purge_imports(&data_dir);
                    }
                }
                if let Some(notifications) =
                    self.app
                        .try_state::<crate::services::notifications::NotificationService>()
                {
                    notifications.on_event(event, data, locked);
                }
            }
            deliver(locked);
        });
    }
}
