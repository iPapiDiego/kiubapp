//! Apartado recuperable de las bases y los adjuntos fallidos, y su terminación tras un corte.
use super::{process::StartOverError, WaBridge};
use crate::services::{data_key, storage_reset};
use std::{fs, io, path::Path};

impl WaBridge {
    /// Aparta las bases sin borrar nada y prepara una clave nueva si hace falta; después despierta al supervisor.
    pub(crate) fn storage_start_over(&self) -> Result<(), StartOverError> {
        self.start_over_using(&mut storage_reset::rename_no_replace)
    }

    /// Igual que [`Self::storage_start_over`], con renombrado inyectable para las pruebas.
    pub(super) fn start_over_using(
        &self,
        rename: &mut dyn FnMut(&Path, &Path) -> io::Result<()>,
    ) -> Result<(), StartOverError> {
        let _gate = self
            .start_over_gate
            .try_lock()
            .map_err(|_| StartOverError)?;
        let code = self.storage.start_over_code().ok_or(StartOverError)?;
        if !matches!(code.as_str(), "key_missing" | "key_invalid" | "key") {
            return Err(StartOverError);
        }
        {
            let active = match self.active.lock() {
                Ok(guard) => guard,
                Err(poisoned) => poisoned.into_inner(),
            };
            if *active {
                return Err(StartOverError);
            }
        }
        let data_dir = match self.data_dir.lock() {
            Ok(guard) => guard.as_ref().cloned(),
            Err(poisoned) => poisoned.into_inner().as_ref().cloned(),
        }
        .ok_or(StartOverError)?;
        let store = match self.key_store.lock() {
            Ok(guard) => guard.as_ref().cloned(),
            Err(poisoned) => poisoned.into_inner().as_ref().cloned(),
        }
        .ok_or(StartOverError)?;
        if matches!(code.as_str(), "key_missing" | "key_invalid") {
            match data_key::DataKey::stored(store.as_ref()) {
                Ok(Some(_)) => {
                    self.storage_retry();
                    return Ok(());
                }
                Ok(None) | Err(data_key::DataKeyError::KeyInvalid) => {}
                Err(_) => return Err(StartOverError),
            }
        }
        let stamp = storage_reset::utc_stamp();
        let pending =
            storage_reset::create_pending(&data_dir, &stamp).map_err(|_| StartOverError)?;
        let moved = match storage_reset::move_databases(&data_dir, &pending, rename) {
            Ok(moved) => moved,
            Err(_) => {
                let _ = fs::remove_dir(&pending);
                return Err(StartOverError);
            }
        };
        let failed = self.failed_epochs();
        if let Some(failed) = &failed {
            if failed.set_aside(&pending).is_err() {
                storage_reset::undo_moves(&moved, rename);
                let _ = fs::remove_dir(&pending);
                return Err(StartOverError);
            }
        }
        if storage_reset::finish_pending(&data_dir, &pending, rename).is_err() {
            if let Some(failed) = &failed {
                let _ = failed.restore_from(&pending);
            }
            storage_reset::undo_moves(&moved, rename);
            let _ = fs::remove_dir(&pending);
            return Err(StartOverError);
        }
        if matches!(code.as_str(), "key_missing" | "key_invalid") {
            data_key::replace_key(store.as_ref()).map_err(|_| StartOverError)?;
        }
        self.storage_retry();
        Ok(())
    }

    /// Termina los apartados cortados antes de leer la clave; si no puede, no se crea nada.
    pub(super) fn finish_pending_set_asides(&self, data_dir: &Path) -> io::Result<()> {
        let _gate = match self.start_over_gate.lock() {
            Ok(guard) => guard,
            Err(poisoned) => poisoned.into_inner(),
        };
        let pending = storage_reset::pending_folders(data_dir)?;
        for folder in pending {
            match storage_reset::pending_content(&folder)? {
                storage_reset::PendingContent::Relevant => {}
                storage_reset::PendingContent::Empty => {
                    let _ = fs::remove_dir(&folder);
                    continue;
                }
                storage_reset::PendingContent::Other => continue,
            }
            let moved = storage_reset::move_databases(
                data_dir,
                &folder,
                &mut storage_reset::rename_no_replace,
            )?;
            if let Err(error) = self.set_aside_failed_attachments(&folder, data_dir) {
                storage_reset::undo_moves(&moved, &mut storage_reset::rename_no_replace);
                return Err(error);
            }
            storage_reset::finish_pending(
                data_dir,
                &folder,
                &mut storage_reset::rename_no_replace,
            )?;
        }
        Ok(())
    }

    fn set_aside_failed_attachments(&self, destination: &Path, data_dir: &Path) -> io::Result<()> {
        if let Some(failed) = self.failed_epochs() {
            return failed.set_aside(destination);
        }
        let root = data_dir.join("failed-attachments");
        let target = destination.join("failed-attachments");
        let source_is_dir = fs::symlink_metadata(&root)
            .is_ok_and(|meta| meta.is_dir() && !meta.file_type().is_symlink());
        if !source_is_dir {
            return Ok(());
        }
        if fs::symlink_metadata(&target).is_ok() {
            return Err(io::Error::new(
                io::ErrorKind::AlreadyExists,
                "destino ocupado",
            ));
        }
        storage_reset::rename_no_replace(&root, &target)
    }
}
