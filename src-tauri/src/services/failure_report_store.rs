//! Último informe de fallos generado y su identificador opaco.
//!
//! `failure_report` guarda aquí el texto exacto que se enseña en el diálogo;
//! `save_failure_report` solo recibe el identificador y escribe ese mismo texto.
//! Un identificador desconocido o antiguo no escribe nada y se olvida al cerrar
//! el diálogo o al bloquear la aplicación.

use super::failure_report::{write_private_report, FailureReport};
use std::path::Path;
use std::sync::{Mutex, OnceLock};

/// Motivo por el que no se puede escribir el último informe guardado.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReportStoreError {
    /// El identificador no existe, es antiguo o se olvidó.
    Missing,
    /// Falló la escritura del archivo elegido.
    Write,
}

struct StoredReport {
    id: String,
    text: String,
}

/// Guarda como máximo el último informe generado con su identificador opaco.
#[derive(Default)]
pub struct ReportStore {
    last: Mutex<Option<StoredReport>>,
}

impl ReportStore {
    pub fn new() -> Self {
        Self::default()
    }

    /// Guarda `text` con un identificador nuevo; invalida el anterior.
    pub fn store(&self, text: String) -> FailureReport {
        let id = uuid::Uuid::new_v4().to_string();
        let mut last = self
            .last
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        *last = Some(StoredReport {
            id: id.clone(),
            text: text.clone(),
        });
        FailureReport { id, text }
    }

    /// Texto asociado a `id`; `None` si es desconocido, antiguo u olvidado.
    pub fn text_for(&self, id: &str) -> Option<String> {
        let last = self
            .last
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        last.as_ref()
            .filter(|stored| stored.id == id)
            .map(|stored| stored.text.clone())
    }

    /// Olvida el informe si coincide con `id`; devuelve si lo olvidó.
    pub fn forget(&self, id: &str) -> bool {
        let mut last = self
            .last
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if last.as_ref().is_some_and(|stored| stored.id == id) {
            *last = None;
            true
        } else {
            false
        }
    }

    /// Olvida el último informe generado (bloqueo de la app o cierre).
    pub fn clear(&self) {
        let mut last = self
            .last
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        *last = None;
    }

    /// Escribe el texto exacto guardado para `id` con permisos `0600`.
    pub fn save_to(&self, id: &str, path: &Path) -> Result<(), ReportStoreError> {
        let text = self.text_for(id).ok_or(ReportStoreError::Missing)?;
        write_private_report(path, &text).map_err(|_| ReportStoreError::Write)
    }
}

static LAST_REPORT: OnceLock<ReportStore> = OnceLock::new();

/// Almacén global del último informe del proceso.
pub fn last_report() -> &'static ReportStore {
    LAST_REPORT.get_or_init(ReportStore::new)
}

/// Olvida el último informe (al bloquear la aplicación o cerrar el diálogo).
pub fn forget_last_report() {
    last_report().clear();
}

#[cfg(test)]
#[path = "failure_report_store_tests.rs"]
mod tests;
