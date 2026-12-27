//! Estado de adjuntos en espera: lote visible, reintentos y copias de vista previa.
//! Las rutas originales nunca salen de este módulo hacia la interfaz.
use super::{asset_file_url, valid_attachment};
use crate::services::cache::ensure_private_dir;
use serde_json::{json, Value};
use std::{
    collections::{HashSet, VecDeque},
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicUsize, Ordering},
        Arc, Mutex, MutexGuard, PoisonError,
    },
    time::Instant,
};

/// Máximo de adjuntos visibles en un lote.
pub(super) const MAX_BATCH: usize = 20;
/// Máximo de envíos fallidos conservados para reintentar.
pub(super) const MAX_RETRY: usize = 50;

/// Copia privada de una foto o video; se borra al soltar el valor.
#[derive(Clone)]
pub(super) struct Preview {
    #[cfg_attr(not(test), allow(dead_code))]
    dir: PathBuf,
    file: PathBuf,
    mime: &'static str,
    _lease: Arc<PreviewLease>,
}
struct PreviewLease(PathBuf);
impl Drop for PreviewLease {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// Archivo validado en espera de envío.
#[derive(Clone)]
pub(super) struct Item {
    pub(super) path: PathBuf,
    pub(super) name: String,
    pub(super) kind: &'static str,
    pub(super) size: u64,
    preview: Option<Preview>,
}

impl Item {
    /// Valida el archivo y, si es foto o video, prepara su vista previa.
    /// Copia en disco: no llamar desde el hilo principal.
    pub(super) fn load(path: &Path, kind: &'static str, root: Option<&Path>) -> Option<Self> {
        if !valid_attachment(path, kind) {
            return None;
        }
        let real = path.canonicalize().ok()?;
        let preview = matches!(kind, "image" | "video")
            .then(|| root.and_then(|root| stage(root, &real)))
            .flatten();
        Some(Self {
            name: path.file_name()?.to_string_lossy().into_owned(),
            size: fs::metadata(&real).ok()?.len(),
            path: path.to_path_buf(),
            kind,
            preview,
        })
    }

    /// Reconstruye la vista de un fallido recuperado del disco sin tocar archivos.
    pub(super) fn stored(name: &str, kind: &'static str, size: u64, path: PathBuf) -> Self {
        Self {
            path,
            name: name.into(),
            kind,
            size,
            preview: None,
        }
    }

    /// Guarda una imagen pegada como copia privada (`0600` dentro de `0700`) y la
    /// usa también como vista previa; se borra al soltar el `Item`.
    pub(super) fn from_pasted(
        bytes: &[u8],
        extension: &str,
        mime: &'static str,
        root: &Path,
    ) -> Option<Self> {
        ensure_private_dir(root.parent()?).ok()?;
        if fs::symlink_metadata(root).is_ok_and(|meta| meta.file_type().is_symlink()) {
            return None;
        }
        ensure_private_dir(root).ok()?;
        let dir = root.join(uuid::Uuid::new_v4().to_string());
        ensure_private_dir(&dir).ok()?;
        let name = format!("imagen-pegada.{extension}");
        let file = dir.join(&name);
        // La vista previa se construye antes de escribir para que un fallo borre lo parcial.
        let preview = Preview {
            _lease: Arc::new(PreviewLease(dir.clone())),
            dir,
            file: file.clone(),
            mime,
        };
        write_private(&preview.file, bytes)?;
        Some(Self {
            name,
            size: bytes.len() as u64,
            path: file,
            kind: "image",
            preview: Some(preview),
        })
    }

    fn json(&self, batch_id: &str, index: usize) -> Value {
        let preview = self.preview.as_ref().and_then(|preview| {
            let url = asset_file_url(&preview.file).ok()?;
            Some(json!({"url": url, "mime": preview.mime}))
        });
        json!({
            "batchId": batch_id, "index": index, "name": self.name,
            "kind": self.kind, "size": self.size, "preview": preview,
        })
    }
}

/// Copia el archivo a `root/<uuid>/`; si falla (p. ej. sin espacio) no hay vista previa.
fn stage(root: &Path, source: &Path) -> Option<Preview> {
    let (ext, mime) = match source.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "jpg" | "jpeg" => ("jpg", "image/jpeg"),
        "png" => ("png", "image/png"),
        "webp" => ("webp", "image/webp"),
        "mp4" => ("mp4", "video/mp4"),
        "mov" => ("mov", "video/quicktime"),
        _ => return None,
    };
    ensure_private_dir(root.parent()?).ok()?;
    if fs::symlink_metadata(root).is_ok_and(|m| m.file_type().is_symlink()) {
        return None;
    }
    ensure_private_dir(root).ok()?;
    let dir = root.join(uuid::Uuid::new_v4().to_string());
    ensure_private_dir(&dir).ok()?;
    let file = dir.join(format!("preview.{ext}"));
    // `preview` se construye antes de copiar para que un fallo borre lo parcial.
    let preview = Preview {
        _lease: Arc::new(PreviewLease(dir.clone())),
        dir,
        file,
        mime,
    };
    fs::copy(source, &preview.file).ok()?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&preview.file, fs::Permissions::from_mode(0o600)).ok()?;
    }
    Some(preview)
}

/// Crea un archivo nuevo solo para el usuario (`0600` en Unix).
fn write_private(path: &Path, bytes: &[u8]) -> Option<()> {
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(path).ok()?;
    file.write_all(bytes).ok()?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o600)).ok()?;
    }
    Some(())
}

/// Lo que pide la interfaz para un archivo del lote; nunca incluye rutas.
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Order {
    pub(super) index: usize,
    pub(super) chat_jid: String,
    pub(super) kind: String,
    pub(super) caption: Option<String>,
    pub(super) reply_to: Option<String>,
    pub(super) client_id: String,
    #[serde(default)]
    pub(super) mentions: Vec<String>,
}

/// Envío en cola, en curso o fallido, con todo lo necesario para repetirlo.
#[derive(Clone)]
pub(super) struct Outgoing {
    pub(super) item: Item,
    pub(super) chat_jid: String,
    pub(super) caption: Option<String>,
    pub(super) reply_to: Option<String>,
    pub(super) client_id: String,
    pub(super) mentions: Vec<String>,
}

/// Contenido protegido del estado de adjuntos.
#[derive(Default)]
pub(super) struct DropState {
    pub(super) active: bool,
    pub(super) batch_id: Option<String>,
    /// Chat en pantalla: un lote pertenece al chat donde se soltó.
    pub(super) chat: Option<String>,
    /// Chat bajo el puntero durante el arrastre; no toca el lote al cambiar.
    pub(super) pointer: Option<String>,
    pub(super) two_panels: bool,
    /// Último aviso de movimiento emitido al puente (freno de `Over`).
    pub(super) drag_emitted: Option<Instant>,
    files: Vec<Option<Item>>,
    /// Archivos ya separados del lote que esperan turno para subir.
    queued: Vec<Outgoing>,
    retry: VecDeque<Outgoing>,
    sending: HashSet<String>,
    copies: Arc<AtomicUsize>,
    root: Option<PathBuf>,
    /// Cambia al vaciar el lote: invalida cargas en curso.
    pub(super) batch_rev: u64,
    /// Cambia al bloquear o cerrar sesión: invalida envíos en curso.
    pub(super) purge_rev: u64,
}

impl DropState {
    pub(super) fn root(&self) -> Option<PathBuf> {
        self.root.clone()
    }

    /// Huecos libres del lote.
    pub(super) fn room(&self) -> usize {
        MAX_BATCH.saturating_sub(self.files.iter().flatten().count())
    }

    /// Añade al lote actual (o crea uno) sin pasar del tope.
    pub(super) fn add(&mut self, items: Vec<Item>) {
        let room = self.room();
        if items.is_empty() {
            return;
        }
        self.batch_id
            .get_or_insert_with(|| uuid::Uuid::new_v4().to_string());
        self.files.extend(items.into_iter().take(room).map(Some));
    }

    /// Lote completo tal como lo ve la interfaz.
    pub(super) fn list(&self) -> Vec<Value> {
        let Some(batch_id) = self.batch_id.as_deref() else {
            return Vec::new();
        };
        self.files
            .iter()
            .enumerate()
            .filter_map(|(index, item)| Some(item.as_ref()?.json(batch_id, index)))
            .collect()
    }

    fn is_batch(&self, batch_id: &str) -> bool {
        self.batch_id.as_deref() == Some(batch_id)
    }

    /// Saca un archivo del lote; los índices de los demás no cambian.
    pub(super) fn take(&mut self, batch_id: &str, index: usize) -> Option<Item> {
        if !self.is_batch(batch_id) {
            return None;
        }
        self.files.get_mut(index)?.take()
    }

    /// Quita un adjunto; falla solo si el lote no es el actual.
    pub(super) fn remove(&mut self, batch_id: &str, index: usize) -> bool {
        let current = self.is_batch(batch_id);
        drop(self.take(batch_id, index));
        current
    }

    /// Vacía el lote sin tocar los reintentos.
    pub(super) fn clear_batch(&mut self) {
        self.files.clear();
        self.batch_id = None;
        self.batch_rev += 1;
    }

    /// Archivos que aún esperan en la bandeja.
    pub(super) fn pending_count(&self) -> usize {
        self.files.iter().flatten().count()
    }

    /// Hasta cuándo se puede emitir un `Over` nuevo (freno del puente).
    pub(super) fn over_allowed(&mut self, now: Instant, min: std::time::Duration) -> bool {
        if self
            .drag_emitted
            .is_some_and(|last| now.duration_since(last) < min)
        {
            return false;
        }
        self.drag_emitted = Some(now);
        true
    }

    /// Fija el chat bajo el puntero sin vaciar el lote en espera.
    pub(super) fn set_pointer(&mut self, chat: Option<String>) {
        self.pointer = chat;
    }
    pub(super) fn set_split_panels(&mut self, two: bool) {
        if self.two_panels != two {
            self.pointer = None;
            self.two_panels = two;
        }
    }

    /// Cambia la pantalla activa: otro chat descarta el lote y sus copias en curso.
    pub(super) fn set_scope(&mut self, active: bool, chat: Option<String>) {
        if active == self.active && chat == self.chat {
            return;
        }
        self.clear_batch();
        self.active = active;
        self.chat = chat;
    }

    /// Separa de una vez los archivos a la cola de salida; si algo no cuadra, no toca nada.
    pub(super) fn enqueue(&mut self, batch_id: &str, orders: Vec<Order>) -> bool {
        let mut seen = std::collections::HashSet::new();
        let valid = self.is_batch(batch_id)
            && self.retry.len() + self.queued.len() + self.sending.len() + orders.len()
                <= MAX_RETRY
            && orders.iter().all(|order| {
                let item = self.files.get(order.index).and_then(Option::as_ref);
                seen.insert(order.index)
                    && item.is_some_and(|item| item.kind == order.kind)
                    && self.chat.as_deref() == Some(order.chat_jid.as_str())
            });
        if !valid {
            return false;
        }
        for order in orders {
            if let Some(item) = self.files.get_mut(order.index).and_then(Option::take) {
                self.queued.push(Outgoing {
                    item,
                    chat_jid: order.chat_jid,
                    caption: order.caption,
                    reply_to: order.reply_to,
                    client_id: order.client_id,
                    mentions: order.mentions,
                });
            }
        }
        if self.files.iter().all(Option::is_none) {
            // Sin subir `batch_rev`: una copia en curso abrirá un lote nuevo.
            self.files.clear();
            self.batch_id = None;
        }
        true
    }

    pub(super) fn copy_jobs(&self, ids: &[String]) -> (Vec<Outgoing>, Arc<AtomicUsize>) {
        let jobs: Vec<_> = self
            .queued
            .iter()
            .filter(|item| ids.contains(&item.client_id))
            .cloned()
            .collect();
        self.copies.fetch_add(jobs.len(), Ordering::AcqRel);
        (jobs, self.copies.clone())
    }

    pub(super) fn take_queued(&mut self, client_id: &str) -> Option<Outgoing> {
        let position = self.queued.iter().position(|v| v.client_id == client_id)?;
        let outgoing = self.queued.remove(position);
        self.sending.insert(outgoing.client_id.clone());
        Some(outgoing)
    }

    /// Guarda un envío fallido, salvo que se haya purgado mientras se enviaba.
    pub(super) fn stash(&mut self, outgoing: Outgoing, purge_rev: u64) {
        if purge_rev != self.purge_rev {
            self.sending.remove(&outgoing.client_id);
            return;
        }
        self.discard(&outgoing.client_id);
        self.retry.push_back(outgoing);
        while self.retry.len() > MAX_RETRY {
            self.retry.pop_front();
        }
    }

    /// En cola o subiéndose: no se puede presentar como fallido.
    pub(super) fn in_flight(&self, client_id: &str) -> bool {
        self.sending.contains(client_id) || self.queued.iter().any(|v| v.client_id == client_id)
    }

    pub(super) fn has_retry(&self, client_id: &str) -> bool {
        self.retry.iter().any(|item| item.client_id == client_id)
    }

    /// Cuenta una copia privada en curso, para no borrar la etapa bajo sus pies.
    pub(super) fn begin_copy(&self) -> Arc<AtomicUsize> {
        self.copies.fetch_add(1, Ordering::AcqRel);
        self.copies.clone()
    }

    pub(super) fn take_retry(&mut self, client_id: &str) -> Option<Outgoing> {
        let position = self.retry.iter().position(|v| v.client_id == client_id)?;
        let outgoing = self.retry.remove(position)?;
        self.sending.insert(outgoing.client_id.clone());
        Some(outgoing)
    }

    pub(super) fn finish_sending(&mut self, id: &str) {
        self.sending.remove(id);
    }

    pub(super) fn discard(&mut self, client_id: &str) {
        drop(self.take_retry(client_id));
        drop(self.take_queued(client_id));
        self.sending.remove(client_id);
    }

    /// Olvida lote y reintentos y borra todas las copias.
    pub(super) fn purge(&mut self) {
        self.clear_batch();
        // `two_panels` describe la pantalla, no el lote: se conserva al bloquear.
        self.pointer = None;
        self.drag_emitted = None;
        self.queued.clear();
        self.retry.clear();
        // `sending` se conserva: la subida sigue y no debe recuperarse como fallida.
        self.purge_rev += 1;
        if self.copies.load(Ordering::Acquire) == 0 {
            if let Some(root) = &self.root {
                let _ = fs::remove_dir_all(root);
            }
        }
    }
}

/// Rutas recibidas del sistema (arrastre o selector), nunca de la interfaz.
#[derive(Default)]
pub struct DroppedFiles(Mutex<DropState>);

impl DroppedFiles {
    pub(super) fn lock(&self) -> MutexGuard<'_, DropState> {
        // Un pánico previo no debe impedir la limpieza al bloquear o salir.
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Fija la carpeta de copias y borra restos de ejecuciones anteriores.
    pub fn init(&self, app_data_dir: &Path) {
        let mut state = self.lock();
        state.root = Some(app_data_dir.join("wa-media").join("staged"));
        state.purge();
    }

    /// Hasta la 1.2.0 las copias vivían en la caché y ya nadie las limpiaría.
    /// Borra solo `wa-media/staged`, sin atravesar enlaces.
    pub fn purge_legacy(cache_dir: &Path) {
        let media = cache_dir.join("wa-media");
        let staged = media.join("staged");
        let real_dir = |path: &Path| fs::symlink_metadata(path).is_ok_and(|m| m.is_dir());
        if real_dir(&media) && real_dir(&staged) {
            // `remove_dir_all` quita los enlaces interiores sin seguirlos.
            let _ = fs::remove_dir_all(staged);
        }
    }

    /// Borra lote, reintentos y copias (bloqueo, cierre de sesión y salida).
    pub fn purge(&self) {
        self.lock().purge();
    }
}

#[cfg(test)]
#[path = "wa_staging_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "wa_queue_tests.rs"]
mod queue_tests;

#[cfg(test)]
#[path = "wa_failed_capacity_tests.rs"]
mod failed_capacity_tests;

#[cfg(test)]
#[path = "wa_failed_state_tests.rs"]
mod failed_state_tests;

#[cfg(test)]
#[path = "wa_staging_legacy_tests.rs"]
mod legacy_tests;

#[cfg(test)]
#[path = "wa_failed_encrypted_tests.rs"]
mod failed_encrypted_tests;
