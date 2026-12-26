//! Instalación automática: cuándo puede empezar y si el disco lo permite.
//!
//! Nada aquí rebaja el camino de instalación: solo decide si se intenta.
use super::{plugin::app_is_locked, InstallKind, UpdaterPhase, UpdaterService, UpdaterStatus};
use std::{
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::{AppHandle, Manager, Runtime};

pub(super) const NOT_WRITABLE: &str = "updater_not_writable";
pub(super) const NO_SPACE: &str = "updater_no_space";
/// Espacio mínimo antes de descargar, aún sin conocer el tamaño.
const MIN_FREE_BYTES: u64 = 300 * 1024 * 1024;

pub(super) type FreeSpace = fn(&Path) -> Option<u64>;

/// Estado propio de la automatización.
pub(super) struct AutoState {
    blocked: Mutex<Option<&'static str>>,
    pub(super) schedule: Mutex<super::scheduler::Schedule>,
    pub(super) waker: Mutex<Option<tauri::async_runtime::Sender<()>>>,
    /// Solo las pruebas cambian el ejecutable o la medida de espacio.
    pub(super) executable: Option<PathBuf>,
    pub(super) free_space: FreeSpace,
}
impl Default for AutoState {
    fn default() -> Self {
        Self {
            blocked: Mutex::new(None),
            schedule: Mutex::default(),
            waker: Mutex::new(None),
            executable: None,
            free_space,
        }
    }
}
impl AutoState {
    pub(super) fn blocked(&self) -> Option<String> {
        self.blocked
            .lock()
            .ok()
            .and_then(|value| value.map(str::to_string))
    }
    pub(super) fn set_blocked(&self, reason: Option<&'static str>) {
        if let Ok(mut value) = self.blocked.lock() {
            *value = reason;
        }
    }
}

/// Lo que impide empezar ahora una búsqueda o instalación automática.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Blocker {
    Locked,
    Call,
    Recording,
    Sending,
}

pub(super) fn blocker<R: Runtime>(app: &AppHandle<R>) -> Option<Blocker> {
    if app_is_locked(app) {
        return Some(Blocker::Locked);
    }
    if let Some(bridge) = app.try_state::<std::sync::Arc<crate::services::wa_bridge::WaBridge>>() {
        if bridge.ringing() {
            return Some(Blocker::Call);
        }
        if bridge.sending() {
            return Some(Blocker::Sending);
        }
    }
    app.try_state::<crate::services::voice::VoiceService>()
        .filter(|voice| voice.in_use())
        .map(|_| Blocker::Recording)
}

/// La `.app` o la AppImage que la instalación sustituiría.
pub(super) fn install_target(kind: InstallKind, executable: Option<&Path>) -> Option<PathBuf> {
    match kind {
        InstallKind::MacosApp => {
            let executable = match executable {
                Some(path) => path.to_path_buf(),
                None => std::env::current_exe().ok()?,
            };
            executable
                .ancestors()
                .find(|path| path.extension().is_some_and(|ext| ext == "app"))
                .map(Path::to_path_buf)
        }
        InstallKind::LinuxAppImage => executable
            .map(Path::to_path_buf)
            .or_else(|| std::env::var_os("APPIMAGE").map(PathBuf::from)),
        _ => None,
    }
}

/// Exige poder sustituir la app sin permisos de administrador: se crea un
/// archivo de prueba a su lado y la app debe ser del mismo usuario y escribible.
/// Si no, el instalador de macOS pediría la contraseña por sorpresa.
#[cfg(unix)]
pub(super) fn replaceable(target: &Path) -> bool {
    use std::os::unix::fs::MetadataExt;
    let Some(parent) = target.parent() else {
        return false;
    };
    let probe = parent.join(format!(".wa-update-probe-{}", uuid::Uuid::new_v4()));
    let Ok(file) = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&probe)
    else {
        return false;
    };
    let owner = file.metadata().map(|meta| meta.uid());
    drop(file);
    let _ = std::fs::remove_file(&probe);
    match (owner, std::fs::metadata(target)) {
        (Ok(uid), Ok(meta)) => meta.uid() == uid && meta.mode() & 0o200 != 0,
        _ => false,
    }
}
#[cfg(not(unix))]
pub(super) fn replaceable(_target: &Path) -> bool {
    false
}

/// Bytes libres según `df`; sin respuesta no se instala sola.
fn free_space(dir: &Path) -> Option<u64> {
    let output = std::process::Command::new("df")
        .arg("-Pk")
        .arg(dir)
        .output()
        .ok()
        .filter(|output| output.status.success())?;
    parse_df(&String::from_utf8_lossy(&output.stdout))
}
/// Columna «Available» (KiB) del formato POSIX; se cuenta desde el final de los
/// números para tolerar espacios en el nombre del dispositivo.
pub(super) fn parse_df(text: &str) -> Option<u64> {
    let fields: Vec<&str> = text.lines().nth(1)?.split_whitespace().collect();
    let capacity = fields.iter().position(|field| field.ends_with('%'))?;
    let available: u64 = fields.get(capacity.checked_sub(1)?)?.parse().ok()?;
    available.checked_mul(1024)
}

/// Hueco para descargar, extraer y conservar la app anterior mientras se cambia.
pub(super) fn enough_space(target: &Path, payload: u64, free: FreeSpace) -> bool {
    let needed = payload.saturating_mul(4).max(MIN_FREE_BYTES);
    [Some(std::env::temp_dir().as_path()), target.parent()]
        .into_iter()
        .flatten()
        .all(|dir| free(dir).is_some_and(|bytes| bytes >= needed))
}

/// Resultado de un intento de instalación automática.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum AutoOutcome {
    /// Apagada, no aplicable o sin versión nueva.
    Skipped,
    Blocked(Blocker),
    /// El disco no lo permite: queda el botón manual.
    Held,
    Installed(String),
    Failed(String),
}

impl UpdaterService {
    pub(super) fn pending_restart(&self) -> bool {
        self.lock_inner().is_ok_and(|inner| {
            matches!(inner.phase, UpdaterPhase::Ready | UpdaterPhase::Restarting)
        })
    }
    pub(super) fn hold_for_space(&self) -> UpdaterStatus {
        self.auto.set_blocked(Some(NO_SPACE));
        if let Ok(mut inner) = self.lock_inner() {
            inner.phase = UpdaterPhase::Available;
            inner.progress = None;
        }
        self.snapshot()
            .unwrap_or_else(|_| self.fail(crate::utils::error::AppError::UpdaterNoSpace))
    }
    /// Instala por detrás la versión ya encontrada; nunca reinicia.
    pub(crate) async fn auto_install<R: Runtime>(&self, app: &AppHandle<R>) -> AutoOutcome {
        let Ok(status) = self.snapshot() else {
            return AutoOutcome::Skipped;
        };
        let wanted = status.auto_update
            && self.install_kind != InstallKind::LinuxDeb
            && status.check_on_startup
            && status.configured
            && status.can_install
            && status.phase == UpdaterPhase::Available;
        if !wanted {
            return AutoOutcome::Skipped;
        }
        if let Some(reason) = blocker(app) {
            return AutoOutcome::Blocked(reason);
        }
        let target = install_target(self.install_kind, self.auto.executable.as_deref());
        let reason = match target {
            Some(target) if !replaceable(&target) => Some(NOT_WRITABLE),
            Some(target) if !enough_space(&target, 0, self.auto.free_space) => Some(NO_SPACE),
            Some(_) => None,
            None => Some(NOT_WRITABLE),
        };
        self.auto.set_blocked(reason);
        if reason.is_some() {
            let _ = tauri::Emitter::emit(app, "updater://state", self.snapshot().ok());
            return AutoOutcome::Held;
        }
        let after = self.install_with(app, false, true).await;
        match after.phase {
            UpdaterPhase::Ready => {
                AutoOutcome::Installed(after.update.map(|info| info.version).unwrap_or_default())
            }
            UpdaterPhase::Error => {
                AutoOutcome::Failed(after.error.map(|info| info.code).unwrap_or_default())
            }
            _ => AutoOutcome::Held,
        }
    }
}
