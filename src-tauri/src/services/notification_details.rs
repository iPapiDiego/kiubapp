//! Ajustes por tipo de aviso, en un archivo aparte de `notifications.json`.
//!
//! El archivo antiguo no cambia de forma: una versión anterior (que rechaza
//! campos desconocidos) sigue leyendo sus tres interruptores e ignora este.

use crate::services::cache::ensure_private_dir;
use crate::services::wa_protocol::valid_chat_jid;
use crate::utils::error::{AppError, AppResult};
use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, fs, path::Path};

/// Tope de chats con sonido propio y de archivos de sonido guardados.
pub const MAX_CHAT_SOUNDS: usize = 500;
pub const MAX_CUSTOM_SOUNDS: usize = 10;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Direct,
    Groups,
    Calls,
    Missed,
    Reactions,
    Statuses,
    Update,
}

impl Kind {
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    pub const ALL: [Kind; 7] = [
        Self::Direct,
        Self::Groups,
        Self::Calls,
        Self::Missed,
        Self::Reactions,
        Self::Statuses,
        Self::Update,
    ];

    pub fn parse(value: &str) -> Option<Self> {
        Some(match value {
            "direct" => Self::Direct,
            "groups" => Self::Groups,
            "calls" => Self::Calls,
            "missed" => Self::Missed,
            "reactions" => Self::Reactions,
            "statuses" => Self::Statuses,
            "update" => Self::Update,
            _ => return None,
        })
    }
}

/// Aviso y sonido de un tipo. El sonido usa el formato de `notification_sounds`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct TypeSetting {
    pub enabled: bool,
    pub sound: String,
}

impl TypeSetting {
    fn new(enabled: bool, sound: &str) -> Self {
        Self {
            enabled,
            sound: sound.into(),
        }
    }
}

/// Sonido copiado por el usuario; el nombre en disco es generado.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct CustomSound {
    pub id: String,
    pub label: String,
    pub ext: String,
}

/// Horario diario de «No molestar», en minutos desde las 00:00 locales.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Schedule {
    pub from: u16,
    pub to: u16,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct NotificationDetails {
    pub direct: TypeSetting,
    pub groups: TypeSetting,
    /// En grupos, avisar solo de menciones y respuestas a mis mensajes.
    pub groups_mentions_only: bool,
    pub calls: TypeSetting,
    pub missed: TypeSetting,
    pub reactions: TypeSetting,
    pub statuses: TypeSetting,
    pub update: TypeSetting,
    pub chat_sounds: BTreeMap<String, String>,
    pub custom: Vec<CustomSound>,
    /// Segundos Unix hasta los que no se avisa.
    pub dnd_until: Option<u64>,
    pub dnd_schedule: Option<Schedule>,
    /// Copia de la preferencia de la interfaz, para «Marcar como leído».
    pub read_receipts: bool,
}

impl Default for NotificationDetails {
    fn default() -> Self {
        let on = TypeSetting::new(true, "default");
        Self {
            direct: on.clone(),
            groups: on.clone(),
            groups_mentions_only: false,
            calls: on.clone(),
            missed: TypeSetting::new(true, "none"),
            reactions: on.clone(),
            statuses: TypeSetting::new(false, "default"),
            update: on,
            chat_sounds: BTreeMap::new(),
            custom: Vec::new(),
            dnd_until: None,
            dnd_schedule: None,
            read_receipts: false,
        }
    }
}

impl NotificationDetails {
    pub fn setting(&self, kind: Kind) -> &TypeSetting {
        match kind {
            Kind::Direct => &self.direct,
            Kind::Groups => &self.groups,
            Kind::Calls => &self.calls,
            Kind::Missed => &self.missed,
            Kind::Reactions => &self.reactions,
            Kind::Statuses => &self.statuses,
            Kind::Update => &self.update,
        }
    }

    /// Sonido de un aviso: el del chat manda sobre el del tipo.
    pub fn sound_for(&self, kind: Kind, chat_jid: Option<&str>) -> &str {
        let chat = matches!(kind, Kind::Direct | Kind::Groups | Kind::Reactions)
            .then_some(chat_jid)
            .flatten()
            .and_then(|jid| self.chat_sounds.get(jid));
        chat.map_or(&self.setting(kind).sound, |sound| sound)
    }

    fn choices(&mut self) -> impl Iterator<Item = &mut String> {
        [
            &mut self.direct,
            &mut self.groups,
            &mut self.calls,
            &mut self.missed,
            &mut self.reactions,
            &mut self.statuses,
            &mut self.update,
        ]
        .into_iter()
        .map(|setting| &mut setting.sound)
        .chain(self.chat_sounds.values_mut())
    }

    /// Descarta lo que no sea válido: elecciones desconocidas, chats y horas.
    pub fn sanitized(mut self) -> Self {
        self.custom.retain(valid_custom);
        self.custom.truncate(MAX_CUSTOM_SOUNDS);
        self.chat_sounds.retain(|jid, _| valid_chat_jid(jid));
        while self.chat_sounds.len() > MAX_CHAT_SOUNDS {
            self.chat_sounds.pop_last();
        }
        let ids: Vec<String> = self.custom.iter().map(|sound| sound.id.clone()).collect();
        for choice in self.choices() {
            if !crate::services::notification_sounds::valid_choice(choice, &ids) {
                *choice = "default".into();
            }
        }
        self.dnd_schedule = self
            .dnd_schedule
            .filter(|s| s.from < 1440 && s.to < 1440 && s.from != s.to);
        self
    }
}

fn valid_custom(sound: &CustomSound) -> bool {
    uuid::Uuid::parse_str(&sound.id).is_ok_and(|id| id.to_string() == sound.id)
        && matches!(sound.ext.as_str(), "wav" | "aiff" | "ogg")
        && sound.label.chars().count() <= 80
}

/// Carga los ajustes; la primera vez los crea sin añadir avisos que no había.
/// `upgraded` indica que ya existían preferencias de una versión anterior.
pub fn load(path: &Path, upgraded: bool) -> NotificationDetails {
    match fs::read(path) {
        Ok(data) => serde_json::from_slice::<NotificationDetails>(&data)
            .unwrap_or_default()
            .sanitized(),
        Err(_) => {
            let mut details = NotificationDetails::default();
            if upgraded {
                details.reactions.enabled = false;
                let _ = save(path, &details);
            }
            details
        }
    }
}

/// Guarda de forma atómica y privada.
pub fn save(path: &Path, details: &NotificationDetails) -> AppResult<()> {
    let failed = || AppError::Internal("No se pudo guardar la preferencia".into());
    ensure_private_dir(path.parent().ok_or_else(failed)?)?;
    let bytes = serde_json::to_vec(details).map_err(|_| failed())?;
    let temp = path.with_extension("tmp");
    write_private(&temp, &bytes).map_err(|_| failed())?;
    fs::rename(&temp, path).map_err(|_| failed())
}

/// Escribe un archivo legible solo por el usuario.
pub(crate) fn write_private(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    let _ = fs::remove_file(path);
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(path)?;
    file.write_all(bytes)?;
    file.sync_all()
}

#[cfg(test)]
#[path = "notification_details_tests.rs"]
mod tests;
