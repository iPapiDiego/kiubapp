//! Almacén privado, separado de la caché, para envíos que pueden reintentarse.
//!
//! Cada registro guarda solo `data.enc` y `meta.enc` (cifrados y autenticados por
//! bloques, `0600` dentro de `0700`) o, si viene de la 1.3.0, la copia en claro
//! `file/<nombre>` con `metadata.json` hasta que se convierta.
use crate::services::{
    attachment_crypto::{sealed_len, AttachmentsKey, EncryptWriter, Part},
    cache::ensure_private_dir,
    wa_protocol::valid_writable_chat_jid,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    fs,
    io::{Read, Write},
    path::{Component, Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex, MutexGuard, PoisonError,
    },
};
use zeroize::Zeroizing;

const MAX_FILES: usize = 50;
const MAX_BYTES: u64 = 1024 * 1024 * 1024;
const MIN_FREE: u64 = 1024 * 1024 * 1024;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FailedMetadata {
    pub client_id: String,
    pub chat_jid: String,
    pub kind: String,
    pub name: String,
    pub caption: Option<String>,
    pub reply_to: Option<String>,
    pub size: u64,
    pub created_at: u64,
    pub reason: String,
    #[serde(default)]
    pub mentions: Vec<String>,
}

pub struct FailedRecord {
    pub metadata: FailedMetadata,
    pub path: PathBuf,
}
#[derive(Debug, PartialEq, Eq)]
pub enum FailedStoreError {
    Invalid,
    Limit,
    Storage,
    Cancelled,
}
type Result<T> = std::result::Result<T, FailedStoreError>;

#[derive(Default)]
struct State {
    revisions: HashMap<String, u64>,
    reserved: HashMap<String, (u64, PathBuf)>,
}

/// Las copias activas se invalidan al borrar una cuenta o descartar un envío.
pub struct FailedStore {
    root: PathBuf,
    generation: AtomicU64,
    state: Mutex<State>,
    key: Mutex<Option<AttachmentsKey>>,
    /// Copias descifradas en uso (`root/.open-*`); `cleanup` no las toca.
    opened: Arc<Mutex<HashSet<PathBuf>>>,
    /// Una sola conversión de copias de la 1.3.0 a la vez por almacén.
    converting: Mutex<()>,
}

fn uuid(value: &str) -> bool {
    uuid::Uuid::parse_str(value).is_ok_and(|id| id.to_string() == value)
}
fn extension(name: &str) -> Option<&str> {
    if name.len() > 255 || Path::new(name).components().count() != 1 || name.contains('\0') {
        return None;
    }
    let ext = Path::new(name).extension()?.to_str()?;
    if ext.is_empty() || ext.len() > 8 || !ext.bytes().all(|c| c.is_ascii_alphanumeric()) {
        return None;
    }
    Some(ext)
}
fn valid(m: &FailedMetadata) -> bool {
    uuid(&m.client_id)
        && valid_writable_chat_jid(&m.chat_jid)
        && matches!(m.kind.as_str(), "image" | "video" | "audio" | "document")
        && extension(&m.name).is_some()
        && m.size > 0
        && m.size <= 100 * 1024 * 1024
        && m.caption
            .as_ref()
            .is_none_or(|s| s.chars().count() <= 65536)
        && m.reply_to
            .as_ref()
            .is_none_or(|s| !s.is_empty() && s.len() <= 256)
        && crate::commands::wa_conversation::valid_send_mentions(&m.chat_jid, &m.mentions)
        && (m.kind != "audio" || m.mentions.is_empty())
        && m.reason.len() <= 64
        && m.reason
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'_')
}
fn plain(path: &Path, directory: bool) -> bool {
    fs::symlink_metadata(path).is_ok_and(|m| {
        !m.file_type().is_symlink() && if directory { m.is_dir() } else { m.is_file() }
    })
}
fn private_file(path: &Path) -> std::io::Result<fs::File> {
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(path)
}
/// Temporal de conversión: se crea o trunca siempre con `0600`.
fn temp_file(path: &Path) -> std::io::Result<fs::File> {
    let mut options = fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(path)
}
fn lock_set(set: &Mutex<HashSet<PathBuf>>) -> MutexGuard<'_, HashSet<PathBuf>> {
    set.lock().unwrap_or_else(PoisonError::into_inner)
}
fn copy_plain(input: &mut dyn Read, output: &mut dyn Write) -> std::io::Result<u64> {
    std::io::copy(input, output)
}

#[cfg(test)]
fn default_key() -> Option<AttachmentsKey> {
    Some(AttachmentsKey::from_bytes([7; 32]))
}
#[cfg(not(test))]
fn default_key() -> Option<AttachmentsKey> {
    None
}

impl FailedStore {
    pub fn new(root: PathBuf) -> Self {
        Self {
            root,
            generation: AtomicU64::new(0),
            state: Mutex::new(State::default()),
            key: Mutex::new(default_key()),
            opened: Arc::new(Mutex::new(HashSet::new())),
            converting: Mutex::new(()),
        }
    }
    pub fn with_key(root: PathBuf, key: Option<AttachmentsKey>) -> Self {
        let store = Self::new(root);
        store.set_key(key);
        store
    }
    pub fn set_key(&self, key: Option<AttachmentsKey>) {
        *self.key.lock().unwrap_or_else(PoisonError::into_inner) = key;
    }
    fn current_key(&self) -> Option<AttachmentsKey> {
        self.key
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }
    pub fn generation(&self) -> u64 {
        self.generation.load(Ordering::Acquire)
    }
    /// Generación y revisión de un registro para no resucitar nada tras un borrado.
    fn token(&self, id: &str) -> Option<(u64, u64)> {
        let state = self.state.lock().ok()?;
        Some((
            self.generation(),
            state.revisions.get(id).copied().unwrap_or(0),
        ))
    }
    fn token_current(&self, id: &str, token: (u64, u64)) -> bool {
        self.generation() == token.0
            && self
                .state
                .lock()
                .is_ok_and(|state| state.revisions.get(id).copied().unwrap_or(0) == token.1)
    }
    fn prepare_root(&self) -> Result<()> {
        if self.root.components().any(|c| c == Component::ParentDir) {
            return Err(FailedStoreError::Invalid);
        }
        // Solo las carpetas propias (la de cuenta y su raíz): por encima puede haber
        // enlaces legítimos del sistema, como `/home` en Fedora Silverblue.
        for ours in self.root.ancestors().take(2) {
            if fs::symlink_metadata(ours).is_ok_and(|m| m.file_type().is_symlink()) {
                return Err(FailedStoreError::Invalid);
            }
        }
        if let Some(parent) = self.root.parent() {
            ensure_private_dir(parent).map_err(|_| FailedStoreError::Storage)?;
        }
        ensure_private_dir(&self.root).map_err(|_| FailedStoreError::Storage)
    }
    pub fn save(
        &self,
        generation: u64,
        source: &Path,
        metadata: &FailedMetadata,
        free: impl Fn(&Path) -> Option<u64>,
    ) -> Result<()> {
        self.save_with(generation, source, metadata, free, copy_plain, || true)
    }
    pub fn save_checked(
        &self,
        generation: u64,
        source: &Path,
        metadata: &FailedMetadata,
        free: impl Fn(&Path) -> Option<u64>,
        verify: impl FnOnce() -> bool,
    ) -> Result<()> {
        self.save_with(generation, source, metadata, free, copy_plain, verify)
    }
    fn save_with(
        &self,
        generation: u64,
        source: &Path,
        metadata: &FailedMetadata,
        free: impl Fn(&Path) -> Option<u64>,
        copy: impl FnOnce(&mut dyn Read, &mut dyn Write) -> std::io::Result<u64>,
        verify: impl FnOnce() -> bool,
    ) -> Result<()> {
        if !valid(metadata) {
            return Err(FailedStoreError::Invalid);
        }
        let own = self.root.join(&metadata.client_id);
        if source.starts_with(&own) {
            return if plain(&own, true) {
                Ok(())
            } else {
                Err(FailedStoreError::Invalid)
            };
        }
        let Some(key) = self.current_key() else {
            return Err(FailedStoreError::Storage);
        };
        // La persona puede haber elegido un enlace: se copia su destino.
        let source = &fs::canonicalize(source).map_err(|_| FailedStoreError::Storage)?;
        if source.starts_with(&own) && plain(&own, true) {
            return Ok(());
        }
        if !plain(source, false)
            || fs::metadata(source)
                .map_err(|_| FailedStoreError::Storage)?
                .len()
                != metadata.size
        {
            return Err(FailedStoreError::Invalid);
        }
        let need = sealed_len(metadata.size);
        let temp = self.root.join(format!(".pending-{}", uuid::Uuid::new_v4()));
        let revision;
        {
            let mut state = self.state.lock().map_err(|_| FailedStoreError::Storage)?;
            if self.generation() != generation {
                return Err(FailedStoreError::Cancelled);
            }
            if state.reserved.contains_key(&metadata.client_id) {
                return Err(FailedStoreError::Storage);
            }
            if plain(&own, true) {
                return Ok(());
            }
            self.prepare_root()?;
            let (count, total) = self.usage()?;
            let reserved = state
                .reserved
                .values()
                .map(|(bytes, _)| *bytes)
                .sum::<u64>();
            if count + state.reserved.len() >= MAX_FILES
                || total.saturating_add(reserved).saturating_add(need) > MAX_BYTES
                || free(&self.root)
                    .is_none_or(|n| n.saturating_sub(reserved).saturating_sub(need) < MIN_FREE)
            {
                return Err(FailedStoreError::Limit);
            }
            revision = state
                .revisions
                .get(&metadata.client_id)
                .copied()
                .unwrap_or(0);
            ensure_private_dir(&temp).map_err(|_| FailedStoreError::Storage)?;
            state
                .reserved
                .insert(metadata.client_id.clone(), (need, temp.clone()));
        }
        let result = (|| -> Result<()> {
            let mut input = fs::File::open(source).map_err(|_| FailedStoreError::Storage)?;
            let output =
                private_file(&temp.join("data.enc")).map_err(|_| FailedStoreError::Storage)?;
            let mut writer = EncryptWriter::new(&key, &metadata.client_id, Part::Data, output)
                .map_err(|_| FailedStoreError::Storage)?;
            let copied = copy(&mut input, &mut writer).map_err(|_| FailedStoreError::Storage)?;
            if copied != metadata.size {
                return Err(FailedStoreError::Invalid);
            }
            let output = writer.finish().map_err(|_| FailedStoreError::Storage)?;
            output.sync_all().map_err(|_| FailedStoreError::Storage)?;
            drop(output);
            let json = Zeroizing::new(
                serde_json::to_vec(metadata).map_err(|_| FailedStoreError::Storage)?,
            );
            let mut meta =
                private_file(&temp.join("meta.enc")).map_err(|_| FailedStoreError::Storage)?;
            let sealed = crate::services::attachment_crypto::seal(
                &key,
                &metadata.client_id,
                Part::Meta,
                &mut &json[..],
                &mut meta,
            )
            .map_err(|_| FailedStoreError::Storage)?;
            if sealed != json.len() as u64 {
                return Err(FailedStoreError::Storage);
            }
            meta.sync_all().map_err(|_| FailedStoreError::Storage)?;
            drop(meta);
            if !verify() {
                return Err(FailedStoreError::Cancelled);
            }
            let state = self.state.lock().map_err(|_| FailedStoreError::Storage)?;
            if self.generation() != generation
                || state
                    .revisions
                    .get(&metadata.client_id)
                    .copied()
                    .unwrap_or(0)
                    != revision
            {
                return Err(FailedStoreError::Cancelled);
            }
            fs::rename(&temp, &own).map_err(|_| FailedStoreError::Storage)?;
            Ok(())
        })();
        if let Ok(mut state) = self.state.lock() {
            if state
                .reserved
                .get(&metadata.client_id)
                .is_some_and(|(_, path)| path == &temp)
            {
                state.reserved.remove(&metadata.client_id);
            }
        }
        if result.is_err() {
            let _ = fs::remove_dir_all(&temp);
        }
        result
    }
    pub fn list(&self, validator: impl Fn(&Path, &str) -> bool) -> Result<Vec<FailedRecord>> {
        let _state = self.state.lock().map_err(|_| FailedStoreError::Storage)?;
        self.prepare_root()?;
        let mut records = Vec::new();
        for entry in fs::read_dir(&self.root).map_err(|_| FailedStoreError::Storage)? {
            let entry = entry.map_err(|_| FailedStoreError::Storage)?;
            let dir = entry.path();
            let id = entry.file_name().to_string_lossy().into_owned();
            if !uuid(&id) || !plain(&dir, true) {
                continue;
            }
            let Some(located) = self.locate(&dir, &id) else {
                continue;
            };
            if !plain(&located.data, false) {
                continue;
            }
            let length = fs::metadata(&located.data)
                .map_err(|_| FailedStoreError::Storage)?
                .len();
            let expected = if located.encrypted {
                sealed_len(located.metadata.size)
            } else {
                located.metadata.size
            };
            if length != expected || !validator(&located.data, &located.metadata.kind) {
                continue;
            }
            records.push(FailedRecord {
                metadata: located.metadata,
                path: located.data,
            });
            if records.len() == MAX_FILES {
                break;
            }
        }
        Ok(records)
    }
    /// Elimina copias interrumpidas y descifrados huérfanos sin tocar los que están en uso.
    pub fn cleanup(&self) -> Result<()> {
        let state = self.state.lock().map_err(|_| FailedStoreError::Storage)?;
        self.prepare_root()?;
        let opened = lock_set(&self.opened);
        for entry in fs::read_dir(&self.root).map_err(|_| FailedStoreError::Storage)? {
            let entry = entry.map_err(|_| FailedStoreError::Storage)?;
            let path = entry.path();
            if !plain(&path, true) {
                continue;
            }
            let name = entry.file_name();
            let name = name.to_string_lossy();
            if name.starts_with(".pending-")
                && !state.reserved.values().any(|(_, active)| active == &path)
            {
                fs::remove_dir_all(path).map_err(|_| FailedStoreError::Storage)?;
            } else if name.starts_with(".open-") && !opened.contains(&path) {
                fs::remove_dir_all(path).map_err(|_| FailedStoreError::Storage)?;
            }
        }
        Ok(())
    }

    /// Invalida una copia en curso sin esperar a borrar sus archivos.
    pub fn invalidate_id(&self, id: &str) {
        if let Ok(mut state) = self.state.lock() {
            let revision = state.revisions.entry(id.into()).or_default();
            *revision = revision.wrapping_add(1);
        }
    }

    pub fn remove(&self, id: &str) -> Result<()> {
        if !uuid(id) {
            return Err(FailedStoreError::Invalid);
        }
        let mut state = self.state.lock().map_err(|_| FailedStoreError::Storage)?;
        *state.revisions.entry(id.into()).or_default() += 1;
        let path = self.root.join(id);
        if plain(&path, true) {
            fs::remove_dir_all(path).map_err(|_| FailedStoreError::Storage)?;
        }
        Ok(())
    }
    /// Invalida inmediatamente las copias en curso sin acceder al disco.
    pub fn invalidate(&self) {
        self.generation.fetch_add(1, Ordering::AcqRel);
    }

    pub fn purge(&self) -> Result<()> {
        let mut state = self.state.lock().map_err(|_| FailedStoreError::Storage)?;
        self.invalidate();
        state.revisions.clear();
        state.reserved.clear();
        if plain(&self.root, true) {
            fs::remove_dir_all(&self.root).map_err(|_| FailedStoreError::Storage)?;
        }
        Ok(())
    }
}

#[path = "failed_open.rs"]
mod opened;
pub use opened::Opened;

#[path = "failed_legacy.rs"]
mod legacy;

#[cfg(test)]
#[path = "failed_attachments_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "failed_encrypted_tests.rs"]
mod encrypted_tests;

#[cfg(test)]
#[path = "failed_legacy_tests.rs"]
mod legacy_tests;

#[cfg(test)]
#[path = "failed_account_tests.rs"]
mod account_tests;

#[cfg(test)]
#[path = "failed_extra_tests.rs"]
mod extra_tests;
