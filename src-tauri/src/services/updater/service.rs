//! Servicio de actualizaciones: estado, llavero, búsqueda, descarga y reinicio.
use super::{
    detect_install_kind, error_info,
    network::{
        check_release, check_url, redirect_policy, verify_plugin_update, CheckOutcome,
        NetworkConfig,
    },
    now_ms,
    plugin::{app_is_locked, map_plugin_error, BusyGuard},
    store::{read_preferences, write_preferences, KeyringTokenStore, Preferences, TokenStore},
    version_is_newer, InstallKind, SecretToken, UpdateInfo, UpdateProgress, UpdaterErrorInfo,
    UpdaterPhase, UpdaterStatus, MANUAL_UPDATE_COMMAND,
};
use crate::utils::error::{AppError, AppResult};
use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex, MutexGuard,
    },
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter};
use tauri_plugin_updater::UpdaterExt;

pub(super) struct Inner {
    pub(super) phase: UpdaterPhase,
    pub(super) update: Option<UpdateInfo>,
    pub(super) progress: Option<UpdateProgress>,
    pub(super) error: Option<UpdaterErrorInfo>,
    prefs: Preferences,
}

/// Servicio de actualizaciones; se registra como estado de Tauri.
pub struct UpdaterService {
    path: PathBuf,
    pub(super) store: Box<dyn TokenStore>,
    pubkey: String,
    current_version: String,
    target: String,
    install_kind: InstallKind,
    pub(super) net: NetworkConfig,
    busy: AtomicBool,
    token_cache: Mutex<Option<bool>>,
    pub(super) inner: Mutex<Inner>,
}

impl UpdaterService {
    /// Crea el servicio en producción; el llavero y la red se configuran aquí.
    pub fn new(path: PathBuf, pubkey: String, current_version: String, target: String) -> Self {
        let prefs = read_preferences(&path);
        Self {
            path,
            store: Box::new(KeyringTokenStore::new()),
            pubkey: pubkey.trim().to_string(),
            current_version,
            target,
            install_kind: detect_install_kind(),
            net: NetworkConfig::github(),
            busy: AtomicBool::new(false),
            token_cache: Mutex::new(None),
            inner: Mutex::new(Inner {
                phase: UpdaterPhase::Idle,
                update: None,
                progress: None,
                error: None,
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
            net,
            busy: AtomicBool::new(false),
            token_cache: Mutex::new(None),
            inner: Mutex::new(Inner {
                phase: UpdaterPhase::Idle,
                update: None,
                progress: None,
                error: None,
                prefs,
            }),
        }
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
            && matches!(
                self.install_kind,
                InstallKind::MacosApp | InstallKind::LinuxAppImage
            );
        UpdaterStatus {
            current_version: self.current_version.clone(),
            has_token,
            configured,
            install_kind: self.install_kind,
            can_install,
            manual_command: (self.install_kind == InstallKind::LinuxDeb)
                .then(|| MANUAL_UPDATE_COMMAND.to_string()),
            check_on_startup: inner.prefs.check_on_startup,
            last_checked_at: inner.prefs.last_checked_at,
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
    fn occupy(&self) -> AppResult<BusyGuard<'_>> {
        if self.busy.swap(true, Ordering::AcqRel) {
            return Err(AppError::UpdaterBusy);
        }
        Ok(BusyGuard(&self.busy))
    }
    fn token(&self) -> AppResult<SecretToken> {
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
    fn fail(&self, error: AppError) -> UpdaterStatus {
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
            configured: self.configured(),
            install_kind: self.install_kind,
            can_install: false,
            manual_command: None,
            check_on_startup: true,
            last_checked_at: None,
            phase: UpdaterPhase::Error,
            update: None,
            progress: None,
            error: Some(error_info(&error)),
        })
    }
    fn emit_snapshot(&self, app: &AppHandle) {
        if let Ok(status) = self.snapshot() {
            let _ = app.emit("updater://state", status);
        }
    }
    fn record_check(&self, now_ms: u64) {
        if let Ok(mut inner) = self.lock_inner() {
            inner.prefs.last_checked_at = Some(now_ms);
            let prefs = inner.prefs.clone();
            let _ = write_preferences(&self.path, &prefs);
        }
    }
    /// Activa o desactiva la búsqueda diaria al iniciar.
    pub fn set_check_on_startup(&self, enabled: bool) -> AppResult<UpdaterStatus> {
        let mut inner = self.lock_inner()?;
        inner.prefs.check_on_startup = enabled;
        let prefs = inner.prefs.clone();
        write_preferences(&self.path, &prefs)?;
        drop(inner);
        self.snapshot()
    }
    /// Busca una versión nueva sin emitir eventos; devuelve siempre un estado.
    pub async fn check(&self, locked: bool) -> UpdaterStatus {
        if let Ok(inner) = self.lock_inner() {
            if matches!(inner.phase, UpdaterPhase::Ready | UpdaterPhase::Restarting) {
                drop(inner);
                return self
                    .snapshot()
                    .unwrap_or_else(|_| self.fail(AppError::UpdaterNotReady));
            }
        }
        if locked {
            return self.fail(AppError::UpdaterLocked);
        }
        if !self.configured() {
            return self.fail(AppError::UpdaterUnconfigured);
        }
        let _guard = match self.occupy() {
            Ok(guard) => guard,
            Err(error) => return self.fail(error),
        };
        let token = match self.token() {
            Ok(token) => token,
            Err(error) => return self.fail(error),
        };
        if let Ok(mut inner) = self.lock_inner() {
            inner.phase = UpdaterPhase::Checking;
            inner.error = None;
            inner.progress = None;
        }
        let started_ms = now_ms();
        let outcome = check_release(&self.net, &token, &self.current_version, &self.target).await;
        self.record_check(started_ms);
        if let Ok(mut inner) = self.lock_inner() {
            match outcome {
                Ok(CheckOutcome::Update(found)) => {
                    inner.phase = UpdaterPhase::Available;
                    inner.update = Some(found.info);
                    inner.error = None;
                    inner.progress = None;
                }
                Ok(CheckOutcome::UpToDate) => {
                    inner.phase = UpdaterPhase::UpToDate;
                    inner.update = None;
                    inner.error = None;
                    inner.progress = None;
                }
                Err(error) => {
                    let info = error_info(&error);
                    inner.phase = if matches!(error, AppError::UpdaterUnconfigured) {
                        UpdaterPhase::Unconfigured
                    } else {
                        UpdaterPhase::Error
                    };
                    inner.update = None;
                    inner.progress = None;
                    inner.error = Some(info);
                }
            }
        }
        self.snapshot()
            .unwrap_or_else(|_| self.fail(AppError::UpdaterOffline))
    }
    /// Variante usada por el comando IPC: busca y emite el estado.
    pub(crate) async fn check_and_emit(&self, app: &AppHandle, locked: bool) -> UpdaterStatus {
        let status = self.check(locked).await;
        let _ = app.emit("updater://state", status.clone());
        status
    }
    /// Descarga, verifica la firma e instala; emite progreso por eventos.
    pub async fn install(&self, app: &AppHandle, locked: bool) -> UpdaterStatus {
        if locked || app_is_locked(app) {
            return self.fail(AppError::UpdaterLocked);
        }
        if !self.configured() {
            return self.fail(AppError::UpdaterUnconfigured);
        }
        match self.install_kind {
            InstallKind::Development => return self.fail(AppError::UpdaterDevelopment),
            InstallKind::LinuxDeb => return self.fail(AppError::UpdaterDebManual),
            InstallKind::Unsupported => return self.fail(AppError::UpdaterInstallFailed),
            InstallKind::MacosApp | InstallKind::LinuxAppImage => {}
        }
        let _guard = match self.occupy() {
            Ok(guard) => guard,
            Err(error) => return self.fail(error),
        };
        let token = match self.token() {
            Ok(token) => token,
            Err(error) => return self.fail(error),
        };
        if let Ok(mut inner) = self.lock_inner() {
            inner.phase = UpdaterPhase::Checking;
            inner.error = None;
            inner.progress = None;
        }
        let found =
            match check_release(&self.net, &token, &self.current_version, &self.target).await {
                Ok(CheckOutcome::Update(found)) => found,
                Ok(CheckOutcome::UpToDate) => return self.fail(AppError::UpdaterNotNewer),
                Err(error) => return self.fail(error),
            };
        if !matches!(
            version_is_newer(&found.info.version, &self.current_version),
            Ok(true)
        ) {
            return self.fail(AppError::UpdaterNotNewer);
        }
        if let Ok(mut inner) = self.lock_inner() {
            inner.update = Some(found.info.clone());
            inner.phase = UpdaterPhase::Downloading;
            inner.progress = Some(UpdateProgress {
                downloaded: 0,
                total: None,
                percent: None,
            });
            inner.error = None;
        }
        self.emit_snapshot(app);
        let url = match tauri::Url::parse(&found.manifest_url) {
            Ok(url) if check_url(&url, &self.net).is_ok() => url,
            _ => return self.fail(AppError::UpdaterInvalidData),
        };
        let net = self.net.clone();
        let auth = format!("Bearer {}", token.expose());
        let updater_result: AppResult<tauri_plugin_updater::Updater> = (|| {
            let builder = app
                .updater_builder()
                .pubkey(self.pubkey.clone())
                .endpoints(vec![url])
                .map_err(|_| AppError::UpdaterInstallFailed)?;
            let builder = builder
                .header("Authorization", auth)
                .map_err(|_| AppError::UpdaterInstallFailed)?;
            let builder = builder
                .header("Accept", "application/octet-stream")
                .map_err(|_| AppError::UpdaterInstallFailed)?;
            let builder = builder
                .header("X-GitHub-Api-Version", "2022-11-28")
                .map_err(|_| AppError::UpdaterInstallFailed)?;
            let builder =
                builder
                    .timeout(Duration::from_secs(300))
                    .configure_client(move |client| {
                        let client = client.redirect(redirect_policy(net.clone()));
                        if net.allow_http {
                            client
                        } else {
                            client.https_only(true)
                        }
                    });
            builder.build().map_err(|_| AppError::UpdaterInstallFailed)
        })();
        let updater = match updater_result {
            Ok(updater) => updater,
            Err(error) => return self.fail(error),
        };
        let update = match updater.check().await {
            Ok(Some(update)) => update,
            Ok(None) => return self.fail(AppError::UpdaterNotNewer),
            Err(error) => return self.fail(map_plugin_error(error)),
        };
        if let Err(error) = verify_plugin_update(
            &found,
            &update.download_url,
            &update.version,
            &update.signature,
            &self.net,
        ) {
            return self.fail(error);
        }
        if !matches!(
            version_is_newer(&update.version, &self.current_version),
            Ok(true)
        ) {
            return self.fail(AppError::UpdaterNotNewer);
        }
        let mut downloaded = 0u64;
        let mut total: Option<u64> = None;
        let mut last_emit = Instant::now() - Duration::from_millis(250);
        let app_chunk = app.clone();
        let app_finish = app.clone();
        let bytes = update
            .download(
                move |chunk_len, content_length| {
                    downloaded = downloaded.saturating_add(chunk_len as u64);
                    if content_length.is_some() {
                        total = content_length;
                    }
                    if let Ok(mut inner) = self.lock_inner() {
                        let percent = total
                            .filter(|value| *value > 0)
                            .map(|value| ((downloaded.saturating_mul(100) / value).min(100)) as u8);
                        inner.progress = Some(UpdateProgress {
                            downloaded,
                            total,
                            percent,
                        });
                    }
                    if last_emit.elapsed() >= Duration::from_millis(100) {
                        last_emit = Instant::now();
                        self.emit_snapshot(&app_chunk);
                    }
                },
                move || {
                    if let Ok(mut inner) = self.lock_inner() {
                        inner.phase = UpdaterPhase::Verifying;
                    }
                    self.emit_snapshot(&app_finish);
                },
            )
            .await;
        let bytes = match bytes {
            Ok(bytes) => bytes,
            Err(error) => return self.fail(map_plugin_error(error)),
        };
        if app_is_locked(app) {
            return self.fail(AppError::UpdaterLocked);
        }
        if let Ok(mut inner) = self.lock_inner() {
            inner.phase = UpdaterPhase::Installing;
            inner.progress = None;
        }
        self.emit_snapshot(app);
        let update_install = update.clone();
        let install_result =
            tauri::async_runtime::spawn_blocking(move || update_install.install(bytes))
                .await
                .map_err(|_| AppError::UpdaterInstallFailed)
                .and_then(|result| result.map_err(map_plugin_error));
        if let Err(error) = install_result {
            return self.fail(error);
        }
        if let Ok(mut inner) = self.lock_inner() {
            inner.phase = UpdaterPhase::Ready;
            inner.progress = None;
            inner.error = None;
            inner.update = Some(found.info);
        }
        let status = self
            .snapshot()
            .unwrap_or_else(|_| self.fail(AppError::UpdaterInstallFailed));
        let _ = app.emit("updater://state", status.clone());
        status
    }
}
