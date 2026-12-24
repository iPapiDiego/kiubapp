//! Nombre e icono visibles: preferencias locales, validación y copia del icono elegido.
//! El identificador, las carpetas y el llavero no cambian con esta personalización.

use crate::utils::error::{AppError, AppResult};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard, RwLock},
};

/// Nombre público de la aplicación.
pub const DEFAULT_NAME: &str = "KiubApp";
/// Nombre que conserva quien ya usaba la app antes del cambio (1.0.1 o anterior).
const LEGACY_NAME: &str = "WhatsApp";
/// Archivos y carpetas que solo existen si la app ya se había usado.
const LEGACY_MARKS: [&str; 4] = [
    "wa",
    "lock-preferences.json",
    "notifications.json",
    "updater.json",
];
const MAX_NAME_CHARS: usize = 30;
pub(crate) const MAX_ICON_BYTES: usize = 1024 * 1024;
const ICON_SIDE: std::ops::RangeInclusive<u32> = 16..=1024;

#[path = "identity_icons.rs"]
mod icons;
use icons::{BUILTIN_ICONS, DEFAULT_ICON};

static CURRENT_NAME: RwLock<Option<String>> = RwLock::new(None);

#[cfg(test)]
thread_local! {
    pub(crate) static TEST_NAME: std::cell::RefCell<Option<String>> = const { std::cell::RefCell::new(None) };
}

/// Nombre visible en este momento (ventana, menús, bandeja y avisos genéricos).
pub fn app_name() -> String {
    // Solo en pruebas: un nombre propio sin afectar a las que corren en paralelo.
    #[cfg(test)]
    if let Some(name) = TEST_NAME.with(|name| name.borrow().clone()) {
        return name;
    }
    CURRENT_NAME
        .read()
        .ok()
        .and_then(|name| name.clone())
        .unwrap_or_else(|| DEFAULT_NAME.to_string())
}

#[derive(Clone, Default, Serialize, Deserialize)]
struct Preferences {
    name: Option<String>,
    /// `None` es el icono original; un incluido por su id o `custom:<archivo>`.
    icon: Option<String>,
}

/// Lo que ve la interfaz; nunca incluye rutas.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IdentityView {
    pub name: String,
    pub default_name: &'static str,
    /// Id de un icono incluido (ver `identity_icons.rs`) o `custom`.
    pub icon: String,
    pub custom_icon: Option<Vec<u8>>,
    pub customized: bool,
}

pub struct IdentityService {
    dir: PathBuf,
    prefs: Mutex<Preferences>,
}

impl IdentityService {
    /// Debe llamarse antes de que otros servicios creen sus archivos: la primera vez
    /// decide por ellos si la instalación es anterior al cambio de nombre.
    pub fn load(dir: &Path) -> Self {
        let path = dir.join("identity.json");
        let prefs = match fs::read(&path) {
            Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or_default(),
            Err(_) => {
                let used = LEGACY_MARKS.iter().any(|mark| dir.join(mark).exists());
                let prefs = Preferences {
                    name: used.then(|| LEGACY_NAME.to_string()),
                    icon: None,
                };
                if store(&path, &prefs).is_err() {
                    eprintln!("No se pudo guardar la identidad de la aplicación");
                }
                prefs
            }
        };
        Self {
            dir: dir.to_path_buf(),
            prefs: Mutex::new(sanitized(prefs)),
        }
    }

    /// Hace visible el nombre guardado al resto de la app.
    pub fn publish(&self) {
        let name = self.view().name;
        if let Ok(mut current) = CURRENT_NAME.write() {
            *current = Some(name);
        }
    }

    pub fn view(&self) -> IdentityView {
        let prefs = self.lock().clone();
        let custom = custom_file(&prefs);
        let custom_icon = custom.and_then(|file| fs::read(self.icons_dir().join(file)).ok());
        let icon = match (&custom, &prefs.icon) {
            (Some(_), _) => "custom".to_string(),
            (None, Some(id)) => id.clone(),
            (None, None) => DEFAULT_ICON.to_string(),
        };
        IdentityView {
            customized: prefs.name.is_some() || prefs.icon.is_some(),
            name: prefs.name.unwrap_or_else(|| DEFAULT_NAME.to_string()),
            default_name: DEFAULT_NAME,
            icon,
            custom_icon,
        }
    }

    pub fn set_name(&self, raw: &str) -> AppResult<()> {
        let name = validate_name(raw)?;
        self.update(|prefs| prefs.name = (name != DEFAULT_NAME).then_some(name))
    }

    pub fn set_builtin_icon(&self, id: &str) -> AppResult<()> {
        if !BUILTIN_ICONS.iter().any(|(known, _)| *known == id) {
            return Err(AppError::IdentityIcon);
        }
        self.update(|prefs| prefs.icon = (id != DEFAULT_ICON).then(|| id.to_string()))
    }

    /// Copia un PNG ya leído al directorio de la app con un nombre propio.
    pub fn set_custom_icon(&self, bytes: &[u8]) -> AppResult<()> {
        validate_png(bytes)?;
        let file = format!("custom-{}.png", uuid::Uuid::new_v4().simple());
        self.write_icon(&file, bytes)?;
        self.update(|prefs| prefs.icon = Some(format!("custom:{file}")))
    }

    /// Vuelve al nombre y al icono originales.
    pub fn reset(&self) -> AppResult<()> {
        self.update(|prefs| *prefs = Preferences::default())
    }

    /// Archivo del icono elegido; `None` si se usa el original del paquete.
    pub fn icon_file(&self) -> AppResult<Option<PathBuf>> {
        let prefs = self.lock().clone();
        if let Some(file) = custom_file(&prefs) {
            let path = self.icons_dir().join(file);
            return Ok(path.is_file().then_some(path));
        }
        let Some((id, bytes)) = prefs
            .icon
            .and_then(|id| BUILTIN_ICONS.iter().find(|(known, _)| *known == id))
        else {
            return Ok(None);
        };
        self.write_icon(&format!("builtin-{id}.png"), bytes)
            .map(Some)
    }

    fn icons_dir(&self) -> PathBuf {
        self.dir.join("icons")
    }

    fn write_icon(&self, file: &str, bytes: &[u8]) -> AppResult<PathBuf> {
        let dir = self.icons_dir();
        fs::create_dir_all(&dir).map_err(|_| AppError::IdentityStorage)?;
        let path = dir.join(file);
        fs::write(&path, bytes).map_err(|_| AppError::IdentityStorage)?;
        Ok(path)
    }

    fn update(&self, change: impl FnOnce(&mut Preferences)) -> AppResult<()> {
        let mut prefs = self.lock();
        let previous = custom_file(&prefs).map(str::to_owned);
        let mut next = prefs.clone();
        change(&mut next);
        store(&self.dir.join("identity.json"), &next)?;
        if let Some(old) = previous.filter(|old| custom_file(&next) != Some(old)) {
            let _ = fs::remove_file(self.icons_dir().join(old));
        }
        *prefs = next;
        Ok(())
    }

    fn lock(&self) -> MutexGuard<'_, Preferences> {
        self.prefs
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }
}

/// Nombre de archivo del icono propio, solo si tiene la forma que genera la app.
fn custom_file(prefs: &Preferences) -> Option<&str> {
    let file = prefs.icon.as_deref()?.strip_prefix("custom:")?;
    let stem = file.strip_prefix("custom-")?.strip_suffix(".png")?;
    (!stem.is_empty() && stem.bytes().all(|b| b.is_ascii_hexdigit())).then_some(file)
}

/// El archivo de preferencias se trata como entrada no fiable.
fn sanitized(mut prefs: Preferences) -> Preferences {
    prefs.name = prefs.name.and_then(|name| validate_name(&name).ok());
    if custom_file(&prefs).is_none() {
        prefs.icon = prefs
            .icon
            .filter(|id| BUILTIN_ICONS.iter().any(|(known, _)| known == id));
    }
    prefs
}

fn store(path: &Path, prefs: &Preferences) -> AppResult<()> {
    let bytes = serde_json::to_vec(prefs).map_err(|_| AppError::IdentityStorage)?;
    let temporary = path.with_extension("json.tmp");
    fs::write(&temporary, bytes)
        .and_then(|()| fs::rename(&temporary, path))
        .map_err(|_| AppError::IdentityStorage)
}

/// Entre 1 y 30 caracteres, sin controles ni marcas que reordenen o partan el texto.
pub(crate) fn validate_name(raw: &str) -> AppResult<String> {
    let name = raw.trim();
    let hidden = |c: char| {
        c.is_control()
            || matches!(c, '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{2069}' | '\u{feff}')
    };
    if name.is_empty() || name.chars().count() > MAX_NAME_CHARS || name.chars().any(hidden) {
        return Err(AppError::IdentityName);
    }
    Ok(name.to_string())
}

/// PNG de tamaño acotado: se miran las medidas antes de decodificarlo.
pub(crate) fn validate_png(bytes: &[u8]) -> AppResult<()> {
    let header = bytes.get(..24).ok_or(AppError::IdentityIcon)?;
    let side = |at: usize| {
        u32::from_be_bytes([header[at], header[at + 1], header[at + 2], header[at + 3]])
    };
    if bytes.len() > MAX_ICON_BYTES
        || !header.starts_with(b"\x89PNG\r\n\x1a\n")
        || &header[12..16] != b"IHDR"
        || !ICON_SIDE.contains(&side(16))
        || !ICON_SIDE.contains(&side(20))
        || tauri::image::Image::from_bytes(bytes).is_err()
    {
        return Err(AppError::IdentityIcon);
    }
    Ok(())
}

#[cfg(test)]
#[path = "identity_tests.rs"]
mod tests;
