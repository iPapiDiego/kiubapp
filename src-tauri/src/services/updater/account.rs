//! Guardado y borrado del permiso de GitHub en el llavero del sistema.
use super::{
    network::validate_token_with_github, SecretToken, UpdaterPhase, UpdaterService, UpdaterStatus,
};
use crate::utils::error::{AppError, AppResult};

impl UpdaterService {
    /// Valida el token contra GitHub y lo guarda solo en el llavero.
    pub async fn save_token(&self, input: &str) -> AppResult<UpdaterStatus> {
        if !self.configured() {
            return Err(AppError::UpdaterUnconfigured);
        }
        let token = SecretToken::parse(input)?;
        validate_token_with_github(&token, &self.net).await?;
        self.store.set(token.expose())?;
        self.cache_token_presence(true);
        {
            let mut inner = self.lock_inner()?;
            if inner.phase != UpdaterPhase::Ready {
                inner.phase = UpdaterPhase::Idle;
                inner.update = None;
            }
            inner.progress = None;
            inner.error = None;
            inner.token_ignored = false;
        }
        self.snapshot()
    }
    /// Borra el token del llavero y limpia el estado de actualización.
    pub fn clear_token(&self) -> AppResult<UpdaterStatus> {
        if !self.configured() {
            return Err(AppError::UpdaterUnconfigured);
        }
        self.store.delete()?;
        self.cache_token_presence(false);
        {
            let mut inner = self.lock_inner()?;
            if inner.phase != UpdaterPhase::Ready {
                inner.phase = UpdaterPhase::Idle;
                inner.update = None;
            }
            inner.progress = None;
            inner.error = None;
            inner.token_ignored = false;
        }
        self.snapshot()
    }
}
