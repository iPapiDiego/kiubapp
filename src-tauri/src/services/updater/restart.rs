//! Condición de la primera búsqueda y estado de reinicio del actualizador.
use super::{error_info, UpdaterPhase, UpdaterService, UpdaterStatus};
use crate::utils::error::{AppError, AppResult};

#[cfg(test)]
pub(super) fn startup_check_due(status: &UpdaterStatus, now_ms: u64) -> bool {
    use super::due_for_startup_check;
    status.configured
        && status.has_token
        && status.check_on_startup
        && !matches!(status.phase, UpdaterPhase::Ready | UpdaterPhase::Restarting)
        && due_for_startup_check(status.check_on_startup, status.last_checked_at, now_ms)
}

impl UpdaterService {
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
