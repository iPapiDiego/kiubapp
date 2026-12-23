//! Búsqueda al iniciar y estado de reinicio del actualizador.
use super::{
    due_for_startup_check, error_info, now_ms, plugin::app_is_locked, UpdaterPhase, UpdaterService,
    UpdaterStatus,
};
use crate::utils::error::{AppError, AppResult};
use std::time::Duration;
use tauri::{AppHandle, Manager};

const STARTUP_DELAY: Duration = Duration::from_secs(30);

pub(super) fn startup_check_due(status: &UpdaterStatus, now_ms: u64) -> bool {
    status.configured
        && status.has_token
        && status.check_on_startup
        && !matches!(status.phase, UpdaterPhase::Ready | UpdaterPhase::Restarting)
        && due_for_startup_check(status.check_on_startup, status.last_checked_at, now_ms)
}

impl UpdaterService {
    /// Búsqueda automática única 30 s después de arrancar (máximo una al día).
    pub fn schedule_startup_check(&self, app: AppHandle) {
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(STARTUP_DELAY).await;
            let service = app.state::<UpdaterService>();
            if app_is_locked(&app) {
                return;
            }
            let Ok(status) = service.snapshot() else {
                return;
            };
            if !startup_check_due(&status, now_ms()) {
                return;
            }
            let _ = service.check_and_emit(&app, false).await;
        });
    }
    /// Marca el reinicio en curso antes de cerrar el sidecar.
    pub fn begin_restart(&self) -> AppResult<UpdaterStatus> {
        let mut inner = self.lock_inner()?;
        if inner.phase != UpdaterPhase::Ready {
            return Err(AppError::UpdaterNotReady);
        }
        inner.phase = UpdaterPhase::Restarting;
        inner.error = None;
        drop(inner);
        self.snapshot()
    }
    /// Restaura el estado listo para reintentar el reinicio si el sidecar estaba ocupado.
    pub fn restore_ready(&self, error: &AppError) -> AppResult<UpdaterStatus> {
        let mut inner = self.lock_inner()?;
        inner.phase = UpdaterPhase::Ready;
        inner.error = Some(error_info(error));
        drop(inner);
        self.snapshot()
    }
}
