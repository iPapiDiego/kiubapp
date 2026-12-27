//! Localización de registros (cifrados o de la 1.3.0) y copias descifradas privadas.
use super::*;
use crate::services::attachment_crypto::{open as decrypt, sealed_len, AttachmentsKey, Part};
use std::io;

/// Máximo del manifiesto de metadatos en claro o cifrado.
const MAX_MANIFEST: u64 = 2 * 1024 * 1024;

pub(super) struct Located {
    pub(super) metadata: FailedMetadata,
    pub(super) data: PathBuf,
    pub(super) encrypted: bool,
}

/// Copia descifrada de un registro, en una carpeta privada que se borra al soltarla.
pub struct Opened {
    dir: PathBuf,
    path: PathBuf,
    opened: Arc<Mutex<HashSet<PathBuf>>>,
}

impl Opened {
    /// Ruta del archivo en claro temporal (`0600` dentro de `.open-*` `0700`).
    pub fn path(&self) -> &Path {
        &self.path
    }
}

impl Drop for Opened {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.dir);
        lock_set(&self.opened).remove(&self.dir);
    }
}

pub(super) fn decrypt_metadata(
    key: &AttachmentsKey,
    id: &str,
    path: &Path,
) -> Option<FailedMetadata> {
    let length = fs::symlink_metadata(path).ok()?.len();
    if length > MAX_MANIFEST {
        return None;
    }
    let mut input = fs::File::open(path).ok()?;
    let mut plain = Vec::new();
    decrypt(key, id, Part::Meta, &mut input, &mut plain).ok()?;
    let metadata: FailedMetadata = serde_json::from_slice(&plain).ok()?;
    (valid(&metadata) && metadata.client_id == id).then_some(metadata)
}

pub(super) fn read_manifest(path: &Path) -> Option<FailedMetadata> {
    let mut bytes = Vec::new();
    fs::File::open(path)
        .ok()?
        .take(MAX_MANIFEST)
        .read_to_end(&mut bytes)
        .ok()?;
    serde_json::from_slice(&bytes).ok()
}

impl FailedStore {
    /// Cuenta registros y bytes (`max(data.enc, original)` por registro) para los límites.
    pub(super) fn usage(&self) -> Result<(usize, u64)> {
        let mut count = 0;
        let mut size: u64 = 0;
        for entry in fs::read_dir(&self.root).map_err(|_| FailedStoreError::Storage)? {
            let entry = entry.map_err(|_| FailedStoreError::Storage)?;
            if !uuid(&entry.file_name().to_string_lossy()) || !plain(&entry.path(), true) {
                continue;
            }
            count += 1;
            let dir = entry.path();
            let data = dir.join("data.enc");
            let encrypted = if plain(&data, false) {
                fs::metadata(&data)
                    .map_err(|_| FailedStoreError::Storage)?
                    .len()
            } else {
                0
            };
            let mut legacy: u64 = 0;
            let files = dir.join("file");
            if plain(&files, true) {
                for file in fs::read_dir(files).map_err(|_| FailedStoreError::Storage)? {
                    let file = file.map_err(|_| FailedStoreError::Storage)?;
                    if plain(&file.path(), false) {
                        legacy = legacy.saturating_add(
                            file.metadata()
                                .map_err(|_| FailedStoreError::Storage)?
                                .len(),
                        );
                    }
                }
            }
            size = size.saturating_add(encrypted.max(legacy));
        }
        Ok((count, size))
    }

    /// Resuelve el registro de `dir`: cifrado si hay `meta.enc`, si no la copia de la 1.3.0.
    pub(super) fn locate(&self, dir: &Path, id: &str) -> Option<Located> {
        let meta_enc = dir.join("meta.enc");
        if plain(&meta_enc, false) {
            let key = self.current_key()?;
            let metadata = decrypt_metadata(&key, id, &meta_enc)?;
            let manifest = dir.join("metadata.json");
            if fs::symlink_metadata(&manifest).is_ok()
                && (!plain(&manifest, false) || read_manifest(&manifest)? != metadata)
            {
                return None;
            }
            return Some(Located {
                metadata,
                data: dir.join("data.enc"),
                encrypted: true,
            });
        }
        let manifest = dir.join("metadata.json");
        if !plain(&manifest, false) {
            return None;
        }
        let metadata = read_manifest(&manifest)?;
        if !valid(&metadata) || metadata.client_id != id {
            return None;
        }
        let files = dir.join("file");
        if !plain(&files, true) {
            return None;
        }
        Some(Located {
            data: files.join(&metadata.name),
            metadata,
            encrypted: false,
        })
    }

    /// Descifra (o copia, si es de la 1.3.0) el registro a una carpeta privada temporal.
    pub fn open(&self, client_id: &str) -> Result<Opened> {
        if !uuid(client_id) || !plain(&self.root, true) {
            return Err(FailedStoreError::Invalid);
        }
        let dir = self.root.join(client_id);
        if !plain(&dir, true) {
            return Err(FailedStoreError::Invalid);
        }
        let located = self
            .locate(&dir, client_id)
            .ok_or(FailedStoreError::Invalid)?;
        let key = self.current_key();
        if located.encrypted && key.is_none() {
            return Err(FailedStoreError::Invalid);
        }
        if !plain(&located.data, false) {
            return Err(FailedStoreError::Invalid);
        }
        let length = fs::metadata(&located.data)
            .map_err(|_| FailedStoreError::Storage)?
            .len();
        let expected = if located.encrypted {
            sealed_len(located.metadata.size)
        } else {
            located.metadata.size
        };
        if length != expected {
            return Err(FailedStoreError::Invalid);
        }
        let open_dir = self.root.join(format!(".open-{}", uuid::Uuid::new_v4()));
        {
            let mut opened = lock_set(&self.opened);
            ensure_private_dir(&open_dir).map_err(|_| FailedStoreError::Storage)?;
            opened.insert(open_dir.clone());
        }
        let opened = Opened {
            path: open_dir.join(&located.metadata.name),
            dir: open_dir,
            opened: self.opened.clone(),
        };
        let result = (|| -> Result<()> {
            let mut output = private_file(opened.path()).map_err(|_| FailedStoreError::Storage)?;
            match (located.encrypted, key) {
                (true, Some(key)) => {
                    let mut input =
                        fs::File::open(&located.data).map_err(|_| FailedStoreError::Storage)?;
                    let written = decrypt(&key, client_id, Part::Data, &mut input, &mut output)
                        .map_err(|_| FailedStoreError::Invalid)?;
                    if written != located.metadata.size {
                        return Err(FailedStoreError::Invalid);
                    }
                }
                (false, _) => {
                    let mut input =
                        fs::File::open(&located.data).map_err(|_| FailedStoreError::Storage)?;
                    let copied =
                        io::copy(&mut input, &mut output).map_err(|_| FailedStoreError::Storage)?;
                    if copied != located.metadata.size {
                        return Err(FailedStoreError::Invalid);
                    }
                }
                _ => return Err(FailedStoreError::Invalid),
            }
            output.sync_all().map_err(|_| FailedStoreError::Storage)?;
            Ok(())
        })();
        match result {
            Ok(()) => Ok(opened),
            Err(error) => {
                drop(opened);
                Err(error)
            }
        }
    }
}
