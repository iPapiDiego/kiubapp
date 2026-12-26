//! Almacén privado, separado de la caché, para envíos que pueden reintentarse.
use crate::services::{cache::ensure_private_dir, wa_protocol::valid_writable_chat_jid};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    fs,
    io::{Read, Write},
    path::{Component, Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex,
    },
};

const MAX_FILES: usize = 50;
const MAX_BYTES: u64 = 1024 * 1024 * 1024;
const MIN_FREE: u64 = 1024 * 1024 * 1024;

#[derive(Clone, Debug, Serialize, Deserialize)]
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

impl FailedStore {
    pub fn new(root: PathBuf) -> Self {
        Self {
            root,
            generation: AtomicU64::new(0),
            state: Mutex::new(State::default()),
        }
    }
    pub fn generation(&self) -> u64 {
        self.generation.load(Ordering::Acquire)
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
        self.save_with(generation, source, metadata, free, std::io::copy, || true)
    }
    pub fn save_checked(
        &self,
        generation: u64,
        source: &Path,
        metadata: &FailedMetadata,
        free: impl Fn(&Path) -> Option<u64>,
        verify: impl FnOnce() -> bool,
    ) -> Result<()> {
        self.save_with(generation, source, metadata, free, std::io::copy, verify)
    }
    fn save_with(
        &self,
        generation: u64,
        source: &Path,
        metadata: &FailedMetadata,
        free: impl Fn(&Path) -> Option<u64>,
        copy: impl FnOnce(&mut fs::File, &mut fs::File) -> std::io::Result<u64>,
        verify: impl FnOnce() -> bool,
    ) -> Result<()> {
        // La persona puede haber elegido un enlace: se copia su destino.
        let source = &fs::canonicalize(source).map_err(|_| FailedStoreError::Storage)?;
        if !valid(metadata)
            || !plain(source, false)
            || fs::metadata(source)
                .map_err(|_| FailedStoreError::Storage)?
                .len()
                != metadata.size
        {
            return Err(FailedStoreError::Invalid);
        }
        let temp = self.root.join(format!(".pending-{}", uuid::Uuid::new_v4()));
        let revision;
        {
            let mut state = self.state.lock().map_err(|_| FailedStoreError::Storage)?;
            if self.generation() != generation {
                return Err(FailedStoreError::Cancelled);
            }
            self.prepare_root()?;
            if state.reserved.contains_key(&metadata.client_id) {
                return Err(FailedStoreError::Storage);
            }
            if plain(&self.root.join(&metadata.client_id), true) {
                return Ok(());
            }
            let (count, total) = self.usage()?;
            let reserved = state
                .reserved
                .values()
                .map(|(bytes, _)| *bytes)
                .sum::<u64>();
            if count + state.reserved.len() >= MAX_FILES
                || total.saturating_add(reserved).saturating_add(metadata.size) > MAX_BYTES
                || free(&self.root).is_none_or(|n| {
                    n.saturating_sub(reserved).saturating_sub(metadata.size) < MIN_FREE
                })
            {
                return Err(FailedStoreError::Limit);
            }
            revision = state
                .revisions
                .get(&metadata.client_id)
                .copied()
                .unwrap_or(0);
            ensure_private_dir(&temp).map_err(|_| FailedStoreError::Storage)?;
            if ensure_private_dir(&temp.join("file")).is_err() {
                let _ = fs::remove_dir_all(&temp);
                return Err(FailedStoreError::Storage);
            }
            state
                .reserved
                .insert(metadata.client_id.clone(), (metadata.size, temp.clone()));
        }
        let file = temp.join("file").join(&metadata.name);
        let result = (|| -> Result<()> {
            let mut input = fs::File::open(source).map_err(|_| FailedStoreError::Storage)?;
            let mut output = private_file(&file).map_err(|_| FailedStoreError::Storage)?;
            let copied = copy(&mut input, &mut output).map_err(|_| FailedStoreError::Storage)?;
            if copied != metadata.size {
                return Err(FailedStoreError::Invalid);
            }
            output.sync_all().map_err(|_| FailedStoreError::Storage)?;
            let mut m =
                private_file(&temp.join("metadata.json")).map_err(|_| FailedStoreError::Storage)?;
            serde_json::to_writer(&mut m, metadata).map_err(|_| FailedStoreError::Storage)?;
            m.flush().map_err(|_| FailedStoreError::Storage)?;
            m.sync_all().map_err(|_| FailedStoreError::Storage)?;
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
            fs::rename(&temp, self.root.join(&metadata.client_id))
                .map_err(|_| FailedStoreError::Storage)?;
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
        let _ = fs::remove_dir_all(&temp);
        result
    }
    fn usage(&self) -> Result<(usize, u64)> {
        let mut count = 0;
        let mut size: u64 = 0;
        for entry in fs::read_dir(&self.root).map_err(|_| FailedStoreError::Storage)? {
            let entry = entry.map_err(|_| FailedStoreError::Storage)?;
            if !uuid(&entry.file_name().to_string_lossy()) || !plain(&entry.path(), true) {
                continue;
            }
            count += 1;
            let files = entry.path().join("file");
            if !plain(&files, true) {
                continue;
            }
            for file in fs::read_dir(files).map_err(|_| FailedStoreError::Storage)? {
                let file = file.map_err(|_| FailedStoreError::Storage)?;
                if plain(&file.path(), false) {
                    size = size.saturating_add(
                        file.metadata()
                            .map_err(|_| FailedStoreError::Storage)?
                            .len(),
                    );
                }
            }
        }
        Ok((count, size))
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
            let manifest = dir.join("metadata.json");
            if !plain(&manifest, false) {
                continue;
            }
            let mut bytes = Vec::new();
            if fs::File::open(manifest)
                .and_then(|f| f.take(512 * 1024).read_to_end(&mut bytes))
                .is_err()
            {
                continue;
            }
            let Ok(m) = serde_json::from_slice::<FailedMetadata>(&bytes) else {
                continue;
            };
            if !valid(&m) || m.client_id != id {
                continue;
            }
            let files = dir.join("file");
            if !plain(&files, true) {
                continue;
            }
            let path = files.join(&m.name);
            if !plain(&path, false)
                || !fs::metadata(&path).is_ok_and(|meta| meta.len() == m.size)
                || !validator(&path, &m.kind)
            {
                continue;
            }
            records.push(FailedRecord { metadata: m, path });
            if records.len() == MAX_FILES {
                break;
            }
        }
        Ok(records)
    }
    /// Elimina copias interrumpidas sin tocar las que aún se están escribiendo.
    pub fn cleanup(&self) -> Result<()> {
        let state = self.state.lock().map_err(|_| FailedStoreError::Storage)?;
        self.prepare_root()?;
        for entry in fs::read_dir(&self.root).map_err(|_| FailedStoreError::Storage)? {
            let entry = entry.map_err(|_| FailedStoreError::Storage)?;
            let path = entry.path();
            if entry.file_name().to_string_lossy().starts_with(".pending-")
                && plain(&path, true)
                && !state.reserved.values().any(|(_, active)| active == &path)
            {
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

#[cfg(test)]
#[path = "failed_attachments_tests.rs"]
mod tests;
