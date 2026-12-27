//! Conversión a cifrado de las copias en claro que dejó la 1.3.0.
use super::opened::{decrypt_metadata, read_manifest};
use super::*;
use crate::services::attachment_crypto::{open as decrypt, seal, sealed_len, Part};
use std::io;

/// Compara el claro descifrado con el original sin cargarlo en memoria.
struct Matches<R: Read> {
    source: R,
    equal: bool,
}
impl<R: Read> Write for Matches<R> {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        let mut expected = vec![0u8; buf.len()];
        match self.source.read_exact(&mut expected) {
            Ok(()) if expected == buf => Ok(buf.len()),
            _ => {
                self.equal = false;
                Err(io::Error::other("no coincide"))
            }
        }
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

fn sync_dir(dir: &Path) -> io::Result<()> {
    fs::File::open(dir)?.sync_all()
}

fn checked_sync(dir: &Path) -> Result<()> {
    sync_dir(dir).map_err(|_| FailedStoreError::Storage)
}

fn cleanup_temps(dir: &Path) {
    let _ = fs::remove_file(dir.join("data.enc.tmp"));
    let _ = fs::remove_file(dir.join("meta.enc.tmp"));
}

fn data_authentic(
    data: &Path,
    id: &str,
    key: &AttachmentsKey,
    metadata: &FailedMetadata,
    original: Option<&Path>,
) -> bool {
    if !plain(data, false)
        || !fs::metadata(data).is_ok_and(|m| m.len() == sealed_len(metadata.size))
    {
        return false;
    }
    let Ok(mut input) = fs::File::open(data) else {
        return false;
    };
    if let Some(path) = original {
        let Ok(mut source) = fs::File::open(path) else {
            return false;
        };
        let mut compare = Matches {
            source: &mut source,
            equal: true,
        };
        decrypt(key, id, Part::Data, &mut input, &mut compare)
            .is_ok_and(|n| compare.equal && n == metadata.size)
    } else {
        decrypt(key, id, Part::Data, &mut input, &mut io::sink()).is_ok_and(|n| n == metadata.size)
    }
}

fn verify_data(
    temp: &Path,
    id: &str,
    key: &AttachmentsKey,
    metadata: &FailedMetadata,
    original: &Path,
) -> Result<()> {
    let mut input = fs::File::open(temp).map_err(|_| FailedStoreError::Storage)?;
    let mut source = fs::File::open(original).map_err(|_| FailedStoreError::Storage)?;
    let mut compare = Matches {
        source: &mut source,
        equal: true,
    };
    let written = decrypt(key, id, Part::Data, &mut input, &mut compare)
        .map_err(|_| FailedStoreError::Invalid)?;
    if !compare.equal || written != metadata.size {
        return Err(FailedStoreError::Invalid);
    }
    Ok(())
}

fn verify_meta(
    temp: &Path,
    id: &str,
    key: &AttachmentsKey,
    metadata: &FailedMetadata,
) -> Result<()> {
    let mut input = fs::File::open(temp).map_err(|_| FailedStoreError::Storage)?;
    let mut plain = Vec::new();
    decrypt(key, id, Part::Meta, &mut input, &mut plain).map_err(|_| FailedStoreError::Invalid)?;
    let parsed: FailedMetadata =
        serde_json::from_slice(&plain).map_err(|_| FailedStoreError::Invalid)?;
    if &parsed != metadata {
        return Err(FailedStoreError::Invalid);
    }
    Ok(())
}

/// Un paso inyectado falla y detiene toda la conversión; un registro fallido no impide los demás.
enum Failure {
    Step,
    Record(FailedStoreError),
}
impl From<FailedStoreError> for Failure {
    fn from(error: FailedStoreError) -> Self {
        Self::Record(error)
    }
}
type Converted<T> = std::result::Result<T, Failure>;

impl FailedStore {
    /// Convierte todas las copias en claro de la 1.3.0 que haya en el almacén.
    pub fn convert_legacy(&self) -> Result<()> {
        self.convert_legacy_with(|_| Ok(()))
    }

    /// Igual que [`Self::convert_legacy`], avisando antes de cada paso.
    pub fn convert_legacy_with(&self, mut step: impl FnMut(&str) -> io::Result<()>) -> Result<()> {
        let Some(key) = self.current_key() else {
            return Err(FailedStoreError::Storage);
        };
        let _conversion = match self.converting.try_lock() {
            Ok(guard) => guard,
            Err(std::sync::TryLockError::WouldBlock) => return Ok(()),
            Err(std::sync::TryLockError::Poisoned(poisoned)) => poisoned.into_inner(),
        };
        if !plain(&self.root, true) {
            return Ok(());
        }
        let entries = fs::read_dir(&self.root).map_err(|_| FailedStoreError::Storage)?;
        let mut records = Vec::new();
        for entry in entries {
            let entry = entry.map_err(|_| FailedStoreError::Storage)?;
            let id = entry.file_name().to_string_lossy().into_owned();
            let dir = entry.path();
            if uuid(&id) && plain(&dir, true) {
                records.push((id, dir));
            }
        }
        records.sort();
        let mut failed = None;
        for (id, dir) in records {
            match self.convert_record(&dir, &id, &key, &mut step) {
                Ok(()) => {}
                Err(Failure::Step) => return Err(FailedStoreError::Storage),
                Err(Failure::Record(error)) => {
                    if failed.is_none() {
                        failed = Some(error);
                    }
                }
            }
        }
        match failed {
            Some(error) => Err(error),
            None => Ok(()),
        }
    }

    fn convert_record(
        &self,
        dir: &Path,
        id: &str,
        key: &AttachmentsKey,
        step: &mut impl FnMut(&str) -> io::Result<()>,
    ) -> Converted<()> {
        let Some(token) = self.token(id) else {
            return Err(Failure::Record(FailedStoreError::Storage));
        };
        let manifest = dir.join("metadata.json");
        let file_dir = dir.join("file");
        let data_path = dir.join("data.enc");
        let meta_path = dir.join("meta.enc");
        let has_manifest = plain(&manifest, false);
        let legacy_meta = if has_manifest {
            read_manifest(&manifest)
        } else {
            None
        };
        let encrypted_meta = if plain(&meta_path, false) {
            decrypt_metadata(key, id, &meta_path)
        } else {
            None
        };
        if let Some(meta) = &encrypted_meta {
            if has_manifest && legacy_meta.as_ref() != Some(meta) {
                return Ok(());
            }
        }
        let pair_ok = encrypted_meta.as_ref().is_some_and(|meta| {
            let original = file_dir.join(&meta.name);
            let exists = plain(&file_dir, true) && plain(&original, false);
            let complete = exists && fs::metadata(&original).is_ok_and(|m| m.len() == meta.size);
            if exists && !complete {
                return false;
            }
            data_authentic(
                &data_path,
                id,
                key,
                meta,
                complete.then_some(original.as_path()),
            )
        });
        if pair_ok {
            if has_manifest {
                step("remove-metadata").map_err(|_| Failure::Step)?;
                if !self.token_current(id, token) {
                    return Err(Failure::Record(FailedStoreError::Cancelled));
                }
                checked_sync(dir)?;
                fs::remove_file(&manifest).map_err(|_| FailedStoreError::Storage)?;
                checked_sync(dir)?;
            }
            if plain(&file_dir, true) {
                step("remove-file").map_err(|_| Failure::Step)?;
                if !self.token_current(id, token) {
                    return Err(Failure::Record(FailedStoreError::Cancelled));
                }
                checked_sync(dir)?;
                fs::remove_dir_all(&file_dir).map_err(|_| FailedStoreError::Storage)?;
                checked_sync(dir)?;
            }
            return Ok(());
        }
        let Some(metadata) = legacy_meta.filter(|m| valid(m) && m.client_id == id) else {
            return Ok(());
        };
        let original = file_dir.join(&metadata.name);
        let complete = plain(&file_dir, true)
            && plain(&original, false)
            && fs::metadata(&original).is_ok_and(|m| m.len() == metadata.size);
        if !complete {
            return Ok(());
        }
        let outcome = (|| -> Converted<()> {
            let data_tmp = dir.join("data.enc.tmp");
            let meta_tmp = dir.join("meta.enc.tmp");
            step("data-write").map_err(|_| Failure::Step)?;
            self.check_token(id, token)?;
            let mut source = fs::File::open(&original).map_err(|_| FailedStoreError::Storage)?;
            let mut output = temp_file(&data_tmp).map_err(|_| FailedStoreError::Storage)?;
            let sealed = seal(key, id, Part::Data, &mut source, &mut output)
                .map_err(|_| FailedStoreError::Storage)?;
            if sealed != metadata.size {
                return Err(Failure::Record(FailedStoreError::Invalid));
            }
            output.sync_all().map_err(|_| FailedStoreError::Storage)?;
            drop(output);

            step("data-verify").map_err(|_| Failure::Step)?;
            self.check_token(id, token)?;
            verify_data(&data_tmp, id, key, &metadata, &original)?;

            step("data-publish").map_err(|_| Failure::Step)?;
            self.check_token(id, token)?;
            fs::rename(&data_tmp, &data_path).map_err(|_| FailedStoreError::Storage)?;
            checked_sync(dir)?;

            step("meta-write").map_err(|_| Failure::Step)?;
            self.check_token(id, token)?;
            let json = serde_json::to_vec(&metadata).map_err(|_| FailedStoreError::Storage)?;
            let mut output = temp_file(&meta_tmp).map_err(|_| FailedStoreError::Storage)?;
            let sealed = seal(key, id, Part::Meta, &mut &json[..], &mut output)
                .map_err(|_| FailedStoreError::Storage)?;
            if sealed != json.len() as u64 {
                return Err(Failure::Record(FailedStoreError::Storage));
            }
            output.sync_all().map_err(|_| FailedStoreError::Storage)?;
            drop(output);

            step("meta-verify").map_err(|_| Failure::Step)?;
            self.check_token(id, token)?;
            verify_meta(&meta_tmp, id, key, &metadata)?;

            step("meta-publish").map_err(|_| Failure::Step)?;
            self.check_token(id, token)?;
            fs::rename(&meta_tmp, &meta_path).map_err(|_| FailedStoreError::Storage)?;
            checked_sync(dir)?;

            step("remove-metadata").map_err(|_| Failure::Step)?;
            self.check_token(id, token)?;
            checked_sync(dir)?;
            fs::remove_file(&manifest).map_err(|_| FailedStoreError::Storage)?;
            checked_sync(dir)?;

            step("remove-file").map_err(|_| Failure::Step)?;
            self.check_token(id, token)?;
            checked_sync(dir)?;
            fs::remove_dir_all(&file_dir).map_err(|_| FailedStoreError::Storage)?;
            checked_sync(dir)?;
            Ok(())
        })();
        if outcome.is_err() {
            cleanup_temps(dir);
        }
        outcome
    }

    fn check_token(&self, id: &str, token: (u64, u64)) -> Result<()> {
        if self.token_current(id, token) {
            Ok(())
        } else {
            Err(FailedStoreError::Cancelled)
        }
    }
}
