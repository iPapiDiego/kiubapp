//! Servicio de actualizaciones: estado, llavero, búsqueda, descarga y reinicio.
use super::{
    auto::{enough_space, install_target, AutoState},
    detect_install_kind, error_info,
    network::{check_url, redirect_policy, verify_plugin_update, CheckOutcome, NetworkConfig},
    plugin::{app_is_locked, download_error, map_plugin_error, BusyGuard},
    store::{read_preferences, write_preferences, KeyringTokenStore, Preferences, TokenStore},
    version_is_newer, InstallKind, SecretToken, UpdateInfo, UpdateProgress, UpdaterErrorInfo,
    UpdaterPhase, UpdaterStatus,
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
use tauri::{AppHandle, Emitter, Runtime};
use tauri_plugin_updater::UpdaterExt;

pub(super) struct Inner {
    pub(super) phase: UpdaterPhase,
    pub(super) update: Option<UpdateInfo>,
    pub(super) progress: Option<UpdateProgress>,
    pub(super) error: Option<UpdaterErrorInfo>,
    /// La última consulta funcionó sin el permiso guardado.
    pub(super) token_ignored: bool,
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
        Self {
            path,
            store: Box::new(KeyringTokenStore::new()),
            pubkey: pubkey.trim().to_string(),
            current_version,
            target,
            install_kind: detect_install_kind(),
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
            auto: AutoState::default(),
            token_cache: Mutex::new(None),
            inner: Mutex::new(Inner {
                phase: UpdaterPhase::Idle,
                update: None,
                progress: None,
                error: None,
                token_ignored: false,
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
            token_ignored: inner.token_ignored,
            configured,
            install_kind: self.install_kind,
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
    fn emit_snapshot<R: Runtime>(&self, app: &AppHandle<R>) {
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
    /// Descarga, verifica la firma e instala; emite progreso por eventos.
    pub async fn install<R: Runtime>(&self, app: &AppHandle<R>, locked: bool) -> UpdaterStatus {
        self.auto.set_blocked(None);
        self.install_with(app, locked, false).await
    }
    /// Camino único de instalación; `auto` añade las comprobaciones de disco.
    pub(super) async fn install_with<R: Runtime>(
        &self,
        app: &AppHandle<R>,
        locked: bool,
        auto: bool,
    ) -> UpdaterStatus {
        // Ya instalada y pendiente de reiniciar: ni se repite ni se pisa el estado.
        if self.pending_restart() {
            return self
                .snapshot()
                .unwrap_or_else(|_| self.fail(AppError::UpdaterNotReady));
        }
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
            // Otra operación manda en el estado: no se pisa.
            Err(error) => return self.snapshot().unwrap_or_else(|_| self.fail(error)),
        };
        if let Ok(mut inner) = self.lock_inner() {
            inner.phase = UpdaterPhase::Checking;
            inner.error = None;
            inner.progress = None;
        }
        let access = match self.find_release().await {
            Ok(access) => access,
            Err(error) => return self.fail(error),
        };
        if let Ok(mut inner) = self.lock_inner() {
            inner.token_ignored = access.token_ignored;
        }
        let token = access.token;
        let found = match access.outcome {
            CheckOutcome::Update(found) => found,
            CheckOutcome::UpToDate => return self.fail(AppError::UpdaterNotNewer),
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
        let url_again = found.manifest_url.clone();
        let net = self.net.clone();
        let auth = token
            .as_ref()
            .map(|token| format!("Bearer {}", token.expose()));
        let updater_result: AppResult<tauri_plugin_updater::Updater> = (|| {
            let mut builder = app.updater_builder();
            if let Some(executable) = &self.auto.executable {
                builder = builder.executable_path(executable);
            }
            let builder = builder
                .pubkey(self.pubkey.clone())
                .endpoints(vec![url])
                .map_err(|_| AppError::UpdaterInstallFailed)?;
            let builder = match auth {
                Some(auth) => builder
                    .header("Authorization", auth)
                    .map_err(|_| AppError::UpdaterInstallFailed)?,
                None => builder,
            };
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
            Err(error) => {
                return self.fail(self.manifest_error(error, &url_again, token.as_ref()).await)
            }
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
            Err(error) => return self.fail(download_error(error, token.is_some())),
        };
        if app_is_locked(app) {
            return self.fail(AppError::UpdaterLocked);
        }
        if auto {
            let target = install_target(self.install_kind, self.auto.executable.as_deref());
            if !target.is_some_and(|t| enough_space(&t, bytes.len() as u64, self.auto.free_space)) {
                return self.hold_for_space();
            }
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
