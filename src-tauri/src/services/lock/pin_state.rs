//! Constancia en disco de si hay PIN, para arrancar sin llavero (Linux sin Secret Service).
use super::storage::{read_state, write_state, StoredState};
use super::{hash_pin, Inner, LockService};
use crate::utils::error::AppResult;
use std::path::Path;

/// Sin llavero solo se abre si consta que nunca se activó un PIN.
pub(super) fn locked_without_keyring(has_pin: Option<bool>) -> bool {
    has_pin != Some(false)
}

/// En una instalación nueva (sin preferencias ni sesión) deja constancia de que no hay PIN.
pub(super) fn mark_fresh_install(path: &Path) {
    let Some(data_dir) = path.parent() else {
        return;
    };
    let absent = |entry: &Path| matches!(entry.try_exists(), Ok(false));
    if absent(path) && absent(&data_dir.join("wa")) {
        remember(path, &mut StoredState::default(), false);
    }
}

/// Anota lo que se sabe del PIN sin tocar el resto de preferencias.
pub(super) fn remember(path: &Path, stored: &mut StoredState, has_pin: bool) {
    if stored.has_pin == Some(has_pin) {
        return;
    }
    stored.has_pin = Some(has_pin);
    if write_state(path, stored).is_err() {
        eprintln!("No se pudo anotar el estado del bloqueo");
    }
}

impl LockService {
    /// Con el llavero caído no se sabe nada nuevo: se conserva lo anotado.
    pub(super) fn known_pin(&self, enabled: bool) -> Option<bool> {
        if enabled {
            Some(true)
        } else if self.store.is_unavailable() {
            read_state(&self.path).has_pin
        } else {
            Some(false)
        }
    }

    /// Anota el PIN antes de guardarlo: un corte a medias deja la app cerrada, no abierta.
    pub(super) fn enable(&self, inner: &mut Inner, pin: &str) -> AppResult<()> {
        let hash = hash_pin(pin)?;
        let previous = read_state(&self.path);
        inner.prefs.enabled = true;
        let result = self.save(inner).and_then(|_| self.store.set(&hash));
        if result.is_err() {
            inner.prefs.enabled = false;
            if write_state(&self.path, &previous).is_err() {
                eprintln!("No se pudo restaurar el estado del bloqueo");
            }
        }
        result
    }
}

#[cfg(test)]
#[path = "pin_state_tests.rs"]
mod tests;
