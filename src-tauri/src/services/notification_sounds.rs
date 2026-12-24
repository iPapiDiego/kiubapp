//! Catálogo de sonidos: propios, del sistema y archivos elegidos por el usuario.
//!
//! Formato de una elección: `default`, `none`, `builtin:<nombre>`,
//! `system:<nombre>` o `custom:<uuid>`.

use crate::services::cache::ensure_private_dir;
use crate::services::notification_details::{write_private, CustomSound, Kind};
use crate::utils::error::{AppError, AppResult};
use std::{
    fs,
    path::{Path, PathBuf},
};

/// Tope de un archivo elegido: 30 s de PCM estéreo caben de sobra.
pub const MAX_BYTES: u64 = 6 * 1024 * 1024;
/// macOS exige menos de 30 segundos; se aplica igual en Linux.
pub const MAX_SECONDS: f64 = 30.0;

/// Sonidos propios, generados por `scripts/sounds/generate.ts`.
pub const BUILTIN: [(&str, &[u8]); 4] = [
    (
        "mensaje",
        include_bytes!("../../resources/sounds/mensaje.wav"),
    ),
    (
        "marimba",
        include_bytes!("../../resources/sounds/marimba.wav"),
    ),
    (
        "cristal",
        include_bytes!("../../resources/sounds/cristal.wav"),
    ),
    (
        "llamada",
        include_bytes!("../../resources/sounds/llamada.wav"),
    ),
];

#[cfg(target_os = "macos")]
const SYSTEM_DIR: (&str, &str) = ("/System/Library/Sounds", "aiff");
#[cfg(not(target_os = "macos"))]
const SYSTEM_DIR: (&str, &str) = ("/usr/share/sounds/freedesktop/stereo", "oga");

/// Sonido listo para reproducir: clave estable y archivo en disco.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SoundRef {
    pub key: String,
    pub path: PathBuf,
}

fn safe_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "-_ ".contains(c))
}

/// Comprueba la forma de una elección; `custom` son los identificadores guardados.
pub fn valid_choice(choice: &str, custom: &[String]) -> bool {
    match choice.split_once(':') {
        None => matches!(choice, "default" | "none"),
        Some(("builtin", name)) => BUILTIN.iter().any(|(known, _)| *known == name),
        Some(("system", name)) => safe_name(name),
        Some(("custom", id)) => custom.iter().any(|known| known == id),
        _ => false,
    }
}

/// Nombres de los sonidos del sistema disponibles en este equipo.
pub fn system_sounds() -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(SYSTEM_DIR.0)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| {
            let path = entry.path();
            (path.extension()? == SYSTEM_DIR.1)
                .then(|| path.file_stem()?.to_str().map(String::from))?
        })
        .filter(|name| safe_name(name))
        .collect();
    names.sort();
    names.truncate(60);
    names
}

/// Carpeta privada con los sonidos propios y los copiados.
pub struct SoundLibrary {
    dir: PathBuf,
}

impl SoundLibrary {
    pub fn new(data_dir: &Path) -> Self {
        Self {
            dir: data_dir.join("sounds"),
        }
    }

    fn builtin(&self, name: &str) -> Option<SoundRef> {
        let (_, bytes) = BUILTIN.iter().find(|(known, _)| *known == name)?;
        let path = self.dir.join(format!("{name}.wav"));
        if fs::metadata(&path).map_or(true, |m| m.len() != bytes.len() as u64) {
            ensure_private_dir(&self.dir).ok()?;
            write_private(&path, bytes).ok()?;
        }
        Some(SoundRef {
            key: format!("builtin-{name}"),
            path,
        })
    }

    /// Archivo de una elección; `None` es silencio. Si falta, suena el propio.
    pub fn resolve(&self, choice: &str, kind: Kind, custom: &[CustomSound]) -> Option<SoundRef> {
        let fallback = if kind == Kind::Calls {
            "llamada"
        } else {
            "mensaje"
        };
        let found = match choice.split_once(':') {
            None if choice == "none" => return None,
            Some(("builtin", name)) => self.builtin(name),
            Some(("system", name)) if safe_name(name) => {
                let path = Path::new(SYSTEM_DIR.0).join(format!("{name}.{}", SYSTEM_DIR.1));
                path.is_file().then(|| SoundRef {
                    key: format!("system-{}", name.replace(' ', "_")),
                    path,
                })
            }
            Some(("custom", id)) => custom.iter().find(|s| s.id == id).and_then(|sound| {
                let path = self.custom_path(sound);
                path.is_file().then(|| SoundRef {
                    key: format!("custom-{}", sound.id),
                    path,
                })
            }),
            _ => None,
        };
        found.or_else(|| self.builtin(fallback))
    }

    pub fn custom_path(&self, sound: &CustomSound) -> PathBuf {
        self.dir.join(format!("custom-{}.{}", sound.id, sound.ext))
    }

    /// Valida y copia un archivo elegido con un nombre generado.
    pub fn import(&self, source: &Path) -> AppResult<CustomSound> {
        let (bytes, ext) = read_sound(source)?;
        ensure_private_dir(&self.dir)?;
        let label: String = source
            .file_stem()
            .and_then(|name| name.to_str())
            .unwrap_or("Sonido")
            .chars()
            .filter(|c| !c.is_control())
            .take(80)
            .collect();
        let sound = CustomSound {
            id: uuid::Uuid::new_v4().to_string(),
            label,
            ext: ext.into(),
        };
        write_private(&self.custom_path(&sound), &bytes)
            .map_err(|_| AppError::Internal("No se pudo copiar el sonido".into()))?;
        Ok(sound)
    }

    pub fn remove(&self, sound: &CustomSound) {
        let _ = fs::remove_file(self.custom_path(sound));
    }
}

fn rejected(reason: &str) -> AppError {
    AppError::InvalidInput(reason.into())
}

/// Lee un sonido comprobando tipo de entrada, tamaño, formato y duración.
pub fn read_sound(source: &Path) -> AppResult<(Vec<u8>, &'static str)> {
    let meta = fs::symlink_metadata(source).map_err(|_| rejected("No se pudo leer el archivo"))?;
    if !meta.is_file() {
        return Err(rejected(
            "Elige un archivo normal, no un enlace ni una carpeta",
        ));
    }
    if meta.len() > MAX_BYTES {
        return Err(rejected("El archivo pesa más de 6 MB"));
    }
    let bytes = fs::read(source).map_err(|_| rejected("No se pudo leer el archivo"))?;
    let (seconds, ext) = crate::services::notification_audio_format::duration(&bytes)
        .ok_or_else(|| rejected(SUPPORTED))?;
    if seconds >= MAX_SECONDS {
        return Err(rejected("El sonido debe durar menos de 30 segundos"));
    }
    Ok((bytes, ext))
}

#[cfg(target_os = "macos")]
const SUPPORTED: &str = "Usa un WAV o AIFF sin comprimir";
#[cfg(not(target_os = "macos"))]
const SUPPORTED: &str = "Usa un WAV, AIFF u OGG";

#[cfg(test)]
#[path = "notification_sounds_tests.rs"]
mod tests;
