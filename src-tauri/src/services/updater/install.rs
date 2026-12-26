//! Descarga firmada y camino de instalación manual o automática.
use super::{
    auto::{enough_space, install_target},
    linux_package,
    network::{check_url, redirect_policy, verify_plugin_update, CheckOutcome},
    plugin::{app_is_locked, download_error, map_plugin_error},
    version_is_newer, InstallKind, UpdateProgress, UpdaterPhase, UpdaterService, UpdaterStatus,
};
use crate::utils::error::{AppError, AppResult};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Runtime};
use tauri_plugin_updater::UpdaterExt;

impl UpdaterService {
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
        self.resolve_package_family().await;
        if app_is_locked(app) {
            return self.fail(AppError::UpdaterLocked);
        }
        match self.install_kind {
            InstallKind::Development => return self.fail(AppError::UpdaterDevelopment),
            InstallKind::LinuxDeb if self.known_package_family().is_none() || auto => {
                return self.fail(AppError::UpdaterDebManual)
            }
            InstallKind::LinuxDeb => {}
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
        if self.install_kind == InstallKind::LinuxDeb && found.signature.is_empty() {
            return self.fail(AppError::UpdaterDebManual);
        }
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
            if let Some(family) = self.known_package_family() {
                builder = builder.target(family.target());
            }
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
        let family = self.known_package_family();
        let runner = self.helper_runner.clone();
        let install_result = tauri::async_runtime::spawn_blocking(move || {
            if let Some(family) = family {
                linux_package::install(family, &bytes, &runner)
            } else {
                update_install.install(bytes).map_err(map_plugin_error)
            }
        })
        .await
        .map_err(|_| AppError::UpdaterInstallFailed)
        .and_then(|result| result);
        if let Err(error) = install_result {
            if matches!(error, AppError::UpdaterAuthDismissed) {
                if let Ok(mut inner) = self.lock_inner() {
                    inner.phase = UpdaterPhase::Available;
                    inner.error = None;
                    inner.progress = None;
                }
                self.emit_snapshot(app);
                return self
                    .snapshot()
                    .unwrap_or_else(|_| self.fail(AppError::UpdaterInstallFailed));
            }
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
