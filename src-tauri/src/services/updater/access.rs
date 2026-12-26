//! Con qué se consulta GitHub: el permiso guardado o, si no sirve, sin permiso.
//!
//! Un repositorio público no necesita permiso. Uno caducado no se borra: se
//! ignora solo si la misma consulta funciona sin él.
use super::{
    network::{check_release, check_release_optional, CheckOutcome},
    InstallKind, SecretToken, UpdaterService,
};
use crate::utils::error::{AppError, AppResult};

pub(super) struct Access {
    pub(super) outcome: CheckOutcome,
    /// El permiso que funcionó; `None` si todo se pide sin `Authorization`.
    pub(super) token: Option<SecretToken>,
    /// Hay un permiso guardado que GitHub rechazó.
    pub(super) token_ignored: bool,
}

impl UpdaterService {
    async fn query(&self, token: Option<&SecretToken>) -> AppResult<CheckOutcome> {
        if self.install_kind == InstallKind::LinuxDeb {
            let target = self
                .known_package_family()
                .map_or(self.target.as_str(), |family| family.target());
            check_release_optional(&self.net, token, &self.current_version, target, true).await
        } else {
            check_release(&self.net, token, &self.current_version, &self.target).await
        }
    }

    pub(super) async fn find_release(&self) -> AppResult<Access> {
        let (token, keyring_failed) = match self.token() {
            Ok(token) => (Some(token), false),
            Err(AppError::UpdaterNoToken) => (None, false),
            Err(_) => (None, true),
        };
        let Some(token) = token else {
            let outcome = self.query(None).await.map_err(|error| match error {
                AppError::UpdaterNoToken if keyring_failed => AppError::UpdaterKeyring,
                other => other,
            })?;
            return Ok(Access {
                outcome,
                token: None,
                token_ignored: false,
            });
        };
        match self.query(Some(&token)).await {
            Ok(outcome) => Ok(Access {
                outcome,
                token: Some(token),
                token_ignored: false,
            }),
            Err(rejected @ (AppError::UpdaterUnauthorized | AppError::UpdaterForbidden)) => {
                match self.query(None).await {
                    Ok(outcome) => Ok(Access {
                        outcome,
                        token: None,
                        token_ignored: true,
                    }),
                    Err(limit @ AppError::UpdaterRateLimited(_)) => Err(limit),
                    Err(_) => Err(rejected),
                }
            }
            Err(error) => Err(error),
        }
    }
}
