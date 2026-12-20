//! Gestión de caché en memoria (con TTL y capacidad máxima) y caché en disco.

use crate::utils::error::AppResult;
use std::collections::HashMap;
use std::fs;
use std::path::{Component, Path};
use std::sync::Mutex;
use std::time::{Duration, Instant};

struct CacheEntry {
    value: String,
    expires_at: Instant,
}

/// Caché ligera en memoria para metadatos y preferencias frecuentes.
pub struct MemoryCache {
    capacity: usize,
    default_ttl: Duration,
    entries: Mutex<HashMap<String, CacheEntry>>,
}

impl MemoryCache {
    /// Crea una nueva caché en memoria con límite de entradas y TTL por defecto.
    pub fn new(capacity: usize, default_ttl: Duration) -> Self {
        Self {
            capacity: capacity.max(1),
            default_ttl,
            entries: Mutex::new(HashMap::new()),
        }
    }

    /// Inserta o actualiza una entrada con el TTL por defecto.
    pub fn set(&self, key: String, value: String) {
        if let Ok(mut map) = self.entries.lock() {
            let now = Instant::now();
            map.retain(|_, entry| entry.expires_at > now);
            if map.len() >= self.capacity && !map.contains_key(&key) {
                if let Some(first_key) = map.keys().next().cloned() {
                    map.remove(&first_key);
                }
            }
            map.insert(
                key,
                CacheEntry {
                    value,
                    expires_at: now + self.default_ttl,
                },
            );
        }
    }

    /// Obtiene un valor vigente por clave, eliminándolo si ya expiró.
    pub fn get(&self, key: &str) -> Option<String> {
        let mut map = self.entries.lock().ok()?;
        let entry = map.get(key)?;
        if entry.expires_at <= Instant::now() {
            map.remove(key);
            return None;
        }
        Some(entry.value.clone())
    }

    /// Vacía todas las entradas en memoria y devuelve cuántas se eliminaron.
    pub fn clear(&self) -> usize {
        if let Ok(mut map) = self.entries.lock() {
            let removed = map.len();
            map.clear();
            removed
        } else {
            0
        }
    }
}

/// Asegura que un directorio privado exista y tenga permisos restrictivos (`0700`) en Unix.
pub fn ensure_private_dir(path: &Path) -> AppResult<()> {
    fs::create_dir_all(path)?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let permissions = fs::Permissions::from_mode(0o700);
        fs::set_permissions(path, permissions)?;
    }

    Ok(())
}

/// Comprueba que una ruta existente esté dentro del directorio permitido,
/// sin componentes ascendentes ni enlaces que apunten fuera de él.
pub fn path_is_within_root(path: &Path, root: &Path) -> bool {
    if path
        .components()
        .any(|component| component == Component::ParentDir)
    {
        return false;
    }
    match (path.canonicalize(), root.canonicalize()) {
        (Ok(path), Ok(root)) => path.starts_with(&root) && path != root,
        _ => false,
    }
}

fn validate_cache_tree(path: &Path, root: &Path) -> AppResult<()> {
    if !path_is_within_root(path, root) || fs::symlink_metadata(path)?.file_type().is_symlink() {
        return Err(crate::utils::error::AppError::Internal(
            "Ruta de caché no permitida".into(),
        ));
    }
    if path.is_dir() {
        for entry in fs::read_dir(path)? {
            validate_cache_tree(&entry?.path(), root)?;
        }
    }
    Ok(())
}

/// Limpia los archivos dentro del directorio de caché sin eliminar el directorio ni la sesión.
pub fn clear_disk_cache(cache_dir: &Path) -> AppResult<u64> {
    if !cache_dir.exists() {
        return Ok(0);
    }
    let entries = fs::read_dir(cache_dir)?.collect::<Result<Vec<_>, _>>()?;
    for entry in &entries {
        validate_cache_tree(&entry.path(), cache_dir)?;
    }
    for entry in &entries {
        let path = entry.path();
        if path.is_dir() {
            fs::remove_dir_all(&path)?;
        } else {
            fs::remove_file(&path)?;
        }
    }
    Ok(entries.len() as u64)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn memory_cache_respects_ttl_and_clear() {
        let cache = MemoryCache::new(2, Duration::from_secs(60));
        cache.set("k1".to_string(), "v1".to_string());
        assert_eq!(cache.get("k1").as_deref(), Some("v1"));
        assert_eq!(cache.clear(), 1);
        assert_eq!(cache.get("k1"), None);
    }

    #[test]
    fn memory_cache_respects_capacity() {
        let cache = MemoryCache::new(2, Duration::from_secs(60));
        cache.set("a".to_string(), "1".to_string());
        cache.set("b".to_string(), "2".to_string());
        cache.set("c".to_string(), "3".to_string());
        let remaining = ["a", "b", "c"]
            .iter()
            .filter(|key| cache.get(key).is_some())
            .count();
        assert_eq!(remaining, 2);
    }

    #[test]
    fn memory_cache_expires_entries() {
        let cache = MemoryCache::new(2, Duration::from_millis(10));
        cache.set("tmp".to_string(), "val".to_string());
        std::thread::sleep(Duration::from_millis(25));
        assert_eq!(cache.get("tmp"), None);
    }
}
