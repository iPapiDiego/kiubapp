//! Coordinación de la época de cuenta de los adjuntos persistidos.
use super::failed_attachments::{FailedStore, Opened};
use crate::services::attachment_crypto::AttachmentsKey;
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    sync::{Arc, Condvar, Mutex},
    time::Duration,
};

#[derive(Default)]
struct State {
    epoch: Option<String>,
    store: Option<Arc<FailedStore>>,
    generation: u64,
    revisions: HashMap<String, u64>,
    /// Clave fijada por `set_key`; si es `None` cada almacén usa la suya por defecto.
    key_override: Option<Option<AttachmentsKey>>,
}

fn store_for(root: &Path, epoch: &str, key: &Option<Option<AttachmentsKey>>) -> Arc<FailedStore> {
    let store = FailedStore::new(root.join(epoch));
    if let Some(key) = key {
        store.set_key(key.clone());
    }
    Arc::new(store)
}

/// No activa ninguna época si el sidecar no confirma un UUID válido.
pub struct FailedEpochs {
    root: PathBuf,
    state: Mutex<State>,
    active: Mutex<usize>,
    drained: Condvar,
}
impl FailedEpochs {
    pub fn new(root: PathBuf) -> Self {
        Self {
            root,
            state: Mutex::new(State::default()),
            active: Mutex::new(0),
            drained: Condvar::new(),
        }
    }
    pub fn start_copy(&self) -> bool {
        if let Ok(mut active) = self.active.lock() {
            *active += 1;
            true
        } else {
            false
        }
    }
    pub fn finish_copy(&self) {
        if let Ok(mut active) = self.active.lock() {
            *active = active.saturating_sub(1);
            if *active == 0 {
                self.drained.notify_all();
            }
        }
    }
    /// Antes de salir deja terminar las copias iniciadas, sin pasar del plazo.
    pub fn wait_for_copies(&self, limit: Duration) {
        if let Ok(active) = self.active.lock() {
            drop(
                self.drained
                    .wait_timeout_while(active, limit, |active| *active > 0),
            );
        }
    }
    pub fn activate(&self, epoch: &str) -> Option<Arc<FailedStore>> {
        if !uuid::Uuid::parse_str(epoch).is_ok_and(|id| id.to_string() == epoch) {
            return None;
        }
        let mut state = self.state.lock().ok()?;
        if state.epoch.as_deref() != Some(epoch) {
            if let Some(old) = state.store.take() {
                old.invalidate();
                state.generation = state.generation.wrapping_add(1);
                state.revisions.clear();
            }
            state.epoch = Some(epoch.into());
            state.store = Some(store_for(&self.root, epoch, &state.key_override));
        }
        state.store.clone()
    }
    pub fn activate_for(
        &self,
        epoch: &str,
        id: &str,
        token: (u64, u64),
    ) -> Option<Arc<FailedStore>> {
        if !uuid::Uuid::parse_str(epoch).is_ok_and(|value| value.to_string() == epoch) {
            return None;
        }
        let mut state = self.state.lock().ok()?;
        if state.generation != token.0 || state.revisions.get(id).copied().unwrap_or(0) != token.1 {
            return None;
        }
        if state.epoch.as_deref() != Some(epoch) {
            if let Some(old) = state.store.take() {
                old.invalidate();
                state.generation = state.generation.wrapping_add(1);
                state.epoch = Some(epoch.into());
                state.store = Some(store_for(&self.root, epoch, &state.key_override));
                return None;
            }
            state.epoch = Some(epoch.into());
            state.store = Some(store_for(&self.root, epoch, &state.key_override));
        }
        state.store.clone()
    }
    /// Fija la clave para el almacén activo y los que se activen después.
    pub fn set_key(&self, key: Option<AttachmentsKey>) {
        if let Ok(mut state) = self.state.lock() {
            state.key_override = Some(key.clone());
            if let Some(store) = &state.store {
                store.set_key(key);
            }
        }
    }

    /// Borra las copias `.open-*` que dejó una salida forzosa o una caída.
    pub fn sweep_opened(&self) -> std::io::Result<()> {
        if !self.root.exists() {
            return Ok(());
        }
        for entry in fs::read_dir(&self.root)? {
            let entry = entry?;
            let folder = entry.path();
            let name = entry.file_name();
            let valid = uuid::Uuid::parse_str(&name.to_string_lossy())
                .is_ok_and(|id| id.to_string() == name.to_string_lossy());
            let plain_dir = fs::symlink_metadata(&folder)
                .is_ok_and(|m| m.is_dir() && !m.file_type().is_symlink());
            if !valid || !plain_dir {
                continue;
            }
            for child in fs::read_dir(&folder)? {
                let child = child?;
                let path = child.path();
                if !child.file_name().to_string_lossy().starts_with(".open-") {
                    continue;
                }
                if fs::symlink_metadata(&path)
                    .is_ok_and(|m| m.is_dir() && !m.file_type().is_symlink())
                {
                    gone(fs::remove_dir_all(&path))?;
                }
            }
        }
        Ok(())
    }

    /// La ruta queda dentro del almacén de adjuntos fallidos.
    pub fn owns(&self, path: &Path) -> bool {
        path.starts_with(&self.root)
    }

    /// Aparta todo el almacén a `destination/failed-attachments` sin borrar ni pisar nada.
    pub fn set_aside(&self, destination: &Path) -> std::io::Result<()> {
        let target = destination.join("failed-attachments");
        let source = fs::symlink_metadata(&self.root)
            .ok()
            .filter(|meta| meta.is_dir() && !meta.file_type().is_symlink());
        if fs::symlink_metadata(&target).is_ok() {
            return if source.is_some() {
                Err(std::io::Error::new(
                    std::io::ErrorKind::AlreadyExists,
                    "destino ocupado",
                ))
            } else {
                Ok(())
            };
        }
        let mut state = self
            .state
            .lock()
            .map_err(|_| std::io::Error::other("state unavailable"))?;
        if let Some(old) = state.store.take() {
            old.invalidate();
            state.generation = state.generation.wrapping_add(1);
            state.revisions.clear();
        }
        state.epoch = None;
        if source.is_none() {
            return Ok(());
        }
        fs::rename(&self.root, target)
    }

    /// Devuelve a su sitio los adjuntos movidos a `destination/failed-attachments`.
    pub(crate) fn restore_from(&self, destination: &Path) -> std::io::Result<()> {
        let source = destination.join("failed-attachments");
        let moved = fs::symlink_metadata(&source)
            .is_ok_and(|meta| meta.is_dir() && !meta.file_type().is_symlink());
        if !moved {
            return Ok(());
        }
        if fs::symlink_metadata(&self.root).is_ok() {
            return Err(std::io::Error::new(
                std::io::ErrorKind::AlreadyExists,
                "destino ocupado",
            ));
        }
        fs::rename(&source, &self.root)
    }

    /// Copia descifrada del registro en el almacén activo (reintentos).
    pub fn open_stored(&self, id: &str) -> Option<Opened> {
        let store = {
            let state = self.state.lock().ok()?;
            state.store.clone()?
        };
        store.open(id).ok()
    }

    /// Captura la generación y revisión antes de comenzar una copia asíncrona.
    pub fn token(&self, id: &str) -> Option<(u64, u64)> {
        let state = self.state.lock().ok()?;
        Some((
            state.generation,
            state.revisions.get(id).copied().unwrap_or(0),
        ))
    }
    pub fn current(&self, id: &str, token: (u64, u64)) -> bool {
        self.state.lock().is_ok_and(|state| {
            state.generation == token.0 && state.revisions.get(id).copied().unwrap_or(0) == token.1
        })
    }
    /// Cancela el resultado antes de eliminar la copia fuera del hilo principal.
    pub fn cancel(&self, id: &str) -> Option<Arc<FailedStore>> {
        let mut state = self.state.lock().ok()?;
        let rev = state.revisions.entry(id.into()).or_default();
        *rev = rev.wrapping_add(1);
        if let Some(store) = &state.store {
            store.invalidate_id(id);
        }
        state.store.clone()
    }

    /// Invalida sin esperar la limpieza de disco.
    pub fn invalidate(&self) -> Option<Arc<FailedStore>> {
        let mut state = self.state.lock().ok()?;
        state.epoch = None;
        state.generation = state.generation.wrapping_add(1);
        state.revisions.clear();
        let store = state.store.take()?;
        store.invalidate();
        Some(store)
    }
    /// Cierre de sesión confirmado: invalida al instante y borra en segundo plano
    /// todas las copias, también si aún no se había pedido la época.
    pub fn purge_account(self: &Arc<Self>, retired: Option<Arc<FailedStore>>) {
        let current = self.invalidate();
        let manager = self.clone();
        std::thread::spawn(move || {
            for store in [retired, current].into_iter().flatten() {
                let _ = store.purge();
            }
            let _ = manager.purge_retired();
        });
    }
    /// Borra las épocas distintas de la conocida.
    pub fn cleanup_other_epochs(&self, epoch: &str) -> std::io::Result<()> {
        self.remove_epochs(Some(epoch))
    }
    /// Borra todas las épocas mientras no haya una cuenta activa.
    pub fn purge_retired(&self) -> std::io::Result<()> {
        self.remove_epochs(None)
    }
    /// Renombra bajo el candado y borra los archivos fuera de él. Se detiene si la
    /// cuenta activa deja de ser `keep`.
    fn remove_epochs(&self, keep: Option<&str>) -> std::io::Result<()> {
        if !self.root.exists() {
            return Ok(());
        }
        for entry in fs::read_dir(&self.root)? {
            let entry = entry?;
            let name = entry.file_name();
            let name = name.to_string_lossy();
            let retired_entry = name
                .strip_prefix(".obsolete-")
                .is_some_and(|id| uuid::Uuid::parse_str(id).is_ok_and(|u| u.to_string() == id));
            if !retired_entry
                && (keep == Some(name.as_ref())
                    || !uuid::Uuid::parse_str(&name).is_ok_and(|id| id.to_string() == name))
            {
                continue;
            }
            let path = entry.path();
            if !fs::symlink_metadata(&path).is_ok_and(|m| m.is_dir() && !m.file_type().is_symlink())
            {
                continue;
            }
            if retired_entry {
                gone(fs::remove_dir_all(path))?;
                continue;
            }
            let retired = self
                .root
                .join(format!(".obsolete-{}", uuid::Uuid::new_v4()));
            {
                let state = self
                    .state
                    .lock()
                    .map_err(|_| std::io::Error::other("state unavailable"))?;
                if state.epoch.as_deref() != keep {
                    return Ok(());
                }
                gone(fs::rename(&path, &retired))?;
            }
            gone(fs::remove_dir_all(retired))?;
        }
        Ok(())
    }
}

/// Otro borrado pudo adelantarse.
fn gone(result: std::io::Result<()>) -> std::io::Result<()> {
    match result {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        other => other,
    }
}

#[cfg(test)]
#[path = "failed_epochs_tests.rs"]
mod tests;
