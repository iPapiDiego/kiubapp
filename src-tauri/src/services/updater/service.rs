//! Servicio de actualizaciones: estado, llavero, búsqueda, descarga y reinicio.
//! La descarga usa `tauri_plugin_updater`; `install` aplica `verify_plugin_update`.
use super::{
    auto::AutoState,
    detect_install_kind, error_info,
    linux_package::{self, HelperRunner, PackageFamily},
    network::NetworkConfig,
    plugin::BusyGuard,
    store::{read_preferences, write_preferences, KeyringTokenStore, Preferences, TokenStore},
    InstallKind, SecretToken, UpdateInfo, UpdateProgress, UpdaterErrorInfo, UpdaterPhase,
    UpdaterStatus,
};
use crate::utils::error::{AppError, AppResult};
use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex, MutexGuard, OnceLock,
    },
};
use tauri::{AppHandle, Emitter, Runtime};

pub(super) struct Inner {
    pub(super) phase: UpdaterPhase,
    pub(super) update: Option<UpdateInfo>,
    pub(super) progress: Option<UpdateProgress>,
    pub(super) error: Option<UpdaterErrorInfo>,
    /// La última consulta funcionó sin el permiso guardado.
    pub(super) token_ignored: bool,
    pub(super) package_available: bool,
    pub(super) prefs: Preferences,
}

/// Servicio de actualizaciones; se registra como estado de Tauri.
pub struct UpdaterService {
    pub(super) path: PathBuf,
    pub(super) store: Box<dyn TokenStore>,
    pub(super) pubkey: String,
    pub(super) current_version: String,
    pub(super) target: String,
    pub(super) install_kind: InstallKind,
    pub(super) package_family: Arc<OnceLock<Option<PackageFamily>>>,
    pub(super) package_detector: Arc<dyn Fn() -> Option<PackageFamily> + Send + Sync>,
    pub(super) helper_runner: HelperRunner,
    pub(super) net: NetworkConfig,
    pub(super) busy: AtomicBool,
    pub(super) auto: AutoState,
    token_cache: Mutex<Option<bool>>,
    pub(super) inner: Mutex<Inner>,
}

impl UpdaterService {
    /// Crea el servicio en producción; el llavero y la red se configuran aquí.
    pub fn new(path: PathBuf, pubkey: String, current_version: String, target: String) -> Self {
        let prefs = read_preferences(&path);
        let kind = detect_install_kind();
        Self {
            path,
            store: Box::new(KeyringTokenStore::new()),
            pubkey: pubkey.trim().to_string(),
            current_version,
            target,
            install_kind: kind,
            package_family: Arc::new(if kind == InstallKind::LinuxDeb {
                OnceLock::new()
            } else {
                OnceLock::from(None)
            }),
            package_detector: Arc::new(linux_package::detect_installed),
            helper_runner: linux_package::runner(),
            net: NetworkConfig::github(),
            busy: AtomicBool::new(false),
            auto: AutoState::default(),
            token_cache: Mutex::new(None),
            inner: Mutex::new(Inner {
                phase: UpdaterPhase::Idle,
                update: None,
                progress: None,
                error: None,
                token_ignored: false,
                package_available: false,
                prefs,
            }),
        }
    }

    #[cfg(test)]
    pub(crate) fn with_parts(
        path: PathBuf,
        store: Box<dyn TokenStore>,
        pubkey: &str,
        current_version: &str,
        target: &str,
        install_kind: InstallKind,
        net: NetworkConfig,
    ) -> Self {
        let prefs = read_preferences(&path);
        Self {
            path,
            store,
            pubkey: pubkey.trim().to_string(),
            current_version: current_version.to_string(),
            target: target.to_string(),
            install_kind,
            package_family: Arc::new(OnceLock::from(None)),
            package_detector: Arc::new(linux_package::detect_installed),
            helper_runner: linux_package::runner(),
            net,
            busy: AtomicBool::new(false),
            auto: AutoState::default(),
            token_cache: Mutex::new(None),
            inner: Mutex::new(Inner {
                phase: UpdaterPhase::Idle,
                update: None,
                progress: None,
                error: None,
                token_ignored: false,
                package_available: false,
                prefs,
            }),
        }
    }

    #[cfg(test)]
    pub(super) fn with_package(
        mut self,
        family: Option<PackageFamily>,
        runner: HelperRunner,
    ) -> Self {
        self.package_family = Arc::new(OnceLock::from(family));
        self.helper_runner = runner;
        self
    }

    #[cfg(test)]
    pub(super) fn with_detector(
        mut self,
        detector: Arc<dyn Fn() -> Option<PackageFamily> + Send + Sync>,
    ) -> Self {
        self.package_family = Arc::new(OnceLock::new());
        self.package_detector = detector;
        self
    }

    pub(super) fn known_package_family(&self) -> Option<PackageFamily> {
        self.package_family.get().copied().flatten()
    }

    /// Detecta una sola vez en un hilo de trabajo, incluso con consultas concurrentes.
    pub(super) async fn resolve_package_family(&self) -> Option<PackageFamily> {
        if let Some(family) = self.package_family.get() {
            return *family;
        }
        let cell = self.package_family.clone();
        let detector = self.package_detector.clone();
        tauri::async_runtime::spawn_blocking(move || *cell.get_or_init(|| detector()))
            .await
            .ok()
            .flatten()
    }

    pub(super) fn configured(&self) -> bool {
        !self.pubkey.trim().is_empty()
    }
    pub(super) fn lock_inner(&self) -> AppResult<MutexGuard<'_, Inner>> {
        self.inner
            .lock()
            .map_err(|_| AppError::Internal("No se pudo leer el estado del actualizador".into()))
    }
    fn status_from(&self, inner: &Inner, has_token: bool) -> UpdaterStatus {
        let configured = self.configured();
        let phase = if !configured {
            UpdaterPhase::Unconfigured
        } else {
            inner.phase.clone()
        };
        let error = if !configured && inner.error.is_none() {
            Some(error_info(&AppError::UpdaterUnconfigured))
        } else {
            inner.error.clone()
        };
        let can_install = configured
            && (matches!(
                self.install_kind,
                InstallKind::MacosApp | InstallKind::LinuxAppImage
            ) || (self.install_kind == InstallKind::LinuxDeb
                && self.known_package_family().is_some()
                && inner.package_available));
        UpdaterStatus {
            current_version: self.current_version.clone(),
            has_token,
            token_ignored: inner.token_ignored,
            configured,
            install_kind: self.install_kind,
            package_family: self.known_package_family(),
            can_install,
            check_on_startup: inner.prefs.check_on_startup,
            last_checked_at: inner.prefs.last_checked_at,
            auto_update: inner.prefs.auto_update,
            auto_blocked: self.auto.blocked(),
            phase,
            update: inner.update.clone(),
            progress: inner.progress.clone(),
            error,
        }
    }
    fn cached_token_presence(&self) -> bool {
        if !self.configured() {
            return false;
        }
        let mut cache = self
            .token_cache
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if let Some(present) = *cache {
            return present;
        }
        let present = self.store.exists().unwrap_or(false);
        *cache = Some(present);
        present
    }
    pub(super) fn cache_token_presence(&self, present: bool) {
        let mut cache = self
            .token_cache
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        *cache = Some(present);
    }
    pub(super) fn snapshot(&self) -> AppResult<UpdaterStatus> {
        let has_token = self.cached_token_presence();
        let inner = self.lock_inner()?;
        Ok(self.status_from(&inner, has_token))
    }
    /// Estado actual sin exponer el token ni URLs.
    pub fn status(&self) -> AppResult<UpdaterStatus> {
        self.snapshot()
    }
    pub(super) fn occupy(&self) -> AppResult<BusyGuard<'_>> {
        if self.busy.swap(true, Ordering::AcqRel) {
            return Err(AppError::UpdaterBusy);
        }
        Ok(BusyGuard(&self.busy))
    }
    pub(super) fn token(&self) -> AppResult<SecretToken> {
        let raw = match self.store.get() {
            Ok(raw) => raw,
            Err(AppError::UpdaterNoToken) => {
                self.cache_token_presence(false);
                return Err(AppError::UpdaterNoToken);
            }
            Err(_) => return Err(AppError::UpdaterKeyring),
        };
        self.cache_token_presence(true);
        SecretToken::parse(&raw).map_err(|_| AppError::UpdaterKeyring)
    }
    /// Recuerda cuánto pidió GitHub esperar, para el reintento automático.
    pub(super) fn note_limit(&self, error: &AppError) {
        if let (AppError::UpdaterRateLimited(secs), Ok(mut schedule)) =
            (error, self.auto.schedule.lock())
        {
            schedule.limited_ms = secs.saturating_mul(1000);
        }
    }
    pub(super) fn fail(&self, error: AppError) -> UpdaterStatus {
        self.note_limit(&error);
        if let Ok(mut inner) = self.lock_inner() {
            let info = error_info(&error);
            inner.phase = if matches!(error, AppError::UpdaterUnconfigured) {
                UpdaterPhase::Unconfigured
            } else {
                UpdaterPhase::Error
            };
            inner.error = Some(info);
            inner.progress = None;
        }
        self.snapshot().unwrap_or_else(|_| UpdaterStatus {
            current_version: self.current_version.clone(),
            has_token: false,
            token_ignored: false,
            configured: self.configured(),
            install_kind: self.install_kind,
            package_family: self.known_package_family(),
            can_install: false,
            check_on_startup: true,
            last_checked_at: None,
            auto_update: true,
            auto_blocked: None,
            phase: UpdaterPhase::Error,
            update: None,
            progress: None,
            error: Some(error_info(&error)),
        })
    }
    pub(super) fn emit_snapshot<R: Runtime>(&self, app: &AppHandle<R>) {
        if let Ok(status) = self.snapshot() {
            let _ = app.emit("updater://state", status);
        }
    }
    pub(super) fn record_check(&self, now_ms: u64) {
        if let Ok(mut inner) = self.lock_inner() {
            inner.prefs.last_checked_at = Some(now_ms);
            let prefs = inner.prefs.clone();
            let _ = write_preferences(&self.path, &prefs);
        }
    }
}
