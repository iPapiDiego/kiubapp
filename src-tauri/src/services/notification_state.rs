//! Estado compartido por el hilo de avisos y los comandos.

use crate::services::notification_details::NotificationDetails;
use crate::services::notification_player::Player;
use crate::services::notification_sounds::SoundLibrary;
use crate::services::notifications::NotificationPreferences;
use std::{
    path::PathBuf,
    sync::{atomic::AtomicBool, atomic::Ordering, Mutex},
};

pub(crate) struct Shared {
    pub prefs: Mutex<NotificationPreferences>,
    pub details: Mutex<NotificationDetails>,
    pub active_chat: Mutex<Option<String>>,
    pub focused: AtomicBool,
    pub data_dir: PathBuf,
    pub library: SoundLibrary,
    /// Tono de llamada y sonidos sueltos; independientes para que escuchar no corte una llamada.
    pub ringer: Player,
    pub effects: Player,
}

impl Shared {
    pub fn focused(&self) -> bool {
        self.focused.load(Ordering::Acquire)
    }

    pub fn prefs(&self) -> NotificationPreferences {
        self.prefs.lock().map(|p| p.clone()).unwrap_or_default()
    }

    pub fn details(&self) -> NotificationDetails {
        self.details.lock().map(|d| d.clone()).unwrap_or_default()
    }

    pub fn active_chat(&self) -> Option<String> {
        self.active_chat.lock().ok().and_then(|c| c.clone())
    }

    /// Copias temporales de fotos adjuntas a avisos.
    pub fn photo_dir(&self) -> PathBuf {
        self.data_dir.join("notification-photos")
    }
}
