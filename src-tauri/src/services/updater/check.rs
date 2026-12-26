//! Búsqueda de versiones y preferencias de la búsqueda y la instalación.
use super::{
    error_info, network::CheckOutcome, now_ms, store::write_preferences, UpdaterPhase,
    UpdaterService, UpdaterStatus,
};
use crate::utils::error::{AppError, AppResult};
use tauri::{AppHandle, Emitter, Runtime};

impl UpdaterService {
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
            // Otra operación manda en el estado: no se pisa.
            Err(error) => return self.snapshot().unwrap_or_else(|_| self.fail(error)),
        };
        self.resolve_package_family().await;
        if let Ok(mut inner) = self.lock_inner() {
            inner.phase = UpdaterPhase::Checking;
            inner.error = None;
            inner.progress = None;
        }
        let started_ms = now_ms();
        let access = self.find_release().await;
        let token_ignored = access.as_ref().is_ok_and(|access| access.token_ignored);
        let outcome = access.map(|access| access.outcome);
        if let Err(error) = &outcome {
            self.note_limit(error);
        }
        self.record_check(started_ms);
        if let Ok(mut inner) = self.lock_inner() {
            inner.token_ignored = token_ignored;
            match outcome {
                Ok(CheckOutcome::Update(found)) => {
                    inner.package_available = !found.signature.is_empty();
                    inner.phase = UpdaterPhase::Available;
                    inner.update = Some(found.info);
                    inner.error = None;
                    inner.progress = None;
                }
                Ok(CheckOutcome::UpToDate) => {
                    inner.package_available = false;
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
    pub(crate) async fn check_and_emit<R: Runtime>(
        &self,
        app: &AppHandle<R>,
        locked: bool,
    ) -> UpdaterStatus {
        if !locked && self.configured() && self.package_family.get().is_none() {
            self.resolve_package_family().await;
            self.emit_snapshot(app);
        }
        let status = self.check(locked).await;
        let _ = app.emit("updater://state", status.clone());
        status
    }
    /// Activa o desactiva la instalación automática de versiones nuevas.
    pub fn set_auto_update(&self, enabled: bool) -> AppResult<UpdaterStatus> {
        let mut inner = self.lock_inner()?;
        inner.prefs.auto_update = enabled;
        let prefs = inner.prefs.clone();
        write_preferences(&self.path, &prefs)?;
        drop(inner);
        self.auto.set_blocked(None);
        self.snapshot()
    }
}
