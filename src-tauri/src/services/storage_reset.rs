//! Aparta las bases cifradas y sus auxiliares a una carpeta privada sin borrar nada.
use std::{
    ffi::{CString, OsString},
    fs, io,
    os::unix::{
        ffi::OsStrExt,
        fs::{DirBuilderExt, PermissionsExt},
    },
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

fn is_database_file(name: &str) -> bool {
    name == "copia"
        || name == "cuenta-actual"
        || name == "data-generation"
        || name.starts_with("antes-de-restaurar-")
        || ["session.db", "chats.db"].iter().any(|base| {
            name == *base
                || name
                    .strip_prefix(base)
                    .is_some_and(|rest| rest.starts_with('-') || rest.starts_with('.'))
        })
}

fn collect(data_dir: &Path) -> io::Result<Vec<OsString>> {
    let mut names = Vec::new();
    for entry in fs::read_dir(data_dir)? {
        let name = entry?.file_name();
        if name.to_str().is_some_and(is_database_file) {
            names.push(name);
        }
    }
    names.sort();
    Ok(names)
}

fn private_dir(path: &Path) -> io::Result<()> {
    fs::DirBuilder::new().mode(0o700).create(path)?;
    if let Err(error) = fs::set_permissions(path, fs::Permissions::from_mode(0o700)) {
        let _ = fs::remove_dir(path);
        return Err(error);
    }
    Ok(())
}

/// Renombra sin reemplazar una entrada existente, incluso si aparece durante la operación.
pub fn rename_no_replace(from: &Path, to: &Path) -> io::Result<()> {
    let raw_from =
        CString::new(from.as_os_str().as_bytes()).map_err(|_| io::ErrorKind::InvalidInput)?;
    let raw_to =
        CString::new(to.as_os_str().as_bytes()).map_err(|_| io::ErrorKind::InvalidInput)?;
    // SAFETY: ambos nombres son cadenas terminadas; el sistema no sigue el enlace final.
    #[cfg(target_os = "macos")]
    let result = unsafe { libc::renamex_np(raw_from.as_ptr(), raw_to.as_ptr(), libc::RENAME_EXCL) };
    #[cfg(target_os = "linux")]
    let result = unsafe {
        libc::renameat2(
            libc::AT_FDCWD,
            raw_from.as_ptr(),
            libc::AT_FDCWD,
            raw_to.as_ptr(),
            libc::RENAME_NOREPLACE,
        )
    };
    let result = if result == 0 {
        Ok(())
    } else {
        Err(io::Error::last_os_error())
    };
    finish_rename(from, to, result)
}

/// Respaldo equivalente al sidecar si el sistema de archivos no admite renombrado exclusivo.
fn finish_rename(from: &Path, to: &Path, result: io::Result<()>) -> io::Result<()> {
    let Err(error) = result else {
        return Ok(());
    };
    if !matches!(
        error.raw_os_error(),
        Some(libc::EINVAL | libc::ENOSYS | libc::ENOTSUP)
    ) {
        return Err(error);
    }
    match fs::symlink_metadata(to) {
        Ok(_) => Err(io::ErrorKind::AlreadyExists.into()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => fs::rename(from, to),
        Err(error) => Err(error),
    }
}

/// Prefijo de la carpeta de un apartado en curso.
pub const PENDING_PREFIX: &str = ".apartando-";
/// Prefijo de la carpeta de un apartado terminado.
pub const DONE_PREFIX: &str = "sin-clave-";

fn taken(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok()
}

fn free_path(data_dir: &Path, prefix: &str, stem: &str) -> PathBuf {
    let first = data_dir.join(format!("{prefix}{stem}"));
    if !taken(&first) {
        return first;
    }
    for n in 2..10_000u32 {
        let candidate = data_dir.join(format!("{prefix}{stem}-{n}"));
        if !taken(&candidate) {
            return candidate;
        }
    }
    data_dir.join(format!("{prefix}{stem}-{}", uuid::Uuid::new_v4()))
}

/// Crea `data_dir/.apartando-<stamp>` (0700) sin pisar otra carpeta.
pub fn create_pending(data_dir: &Path, stamp: &str) -> io::Result<PathBuf> {
    loop {
        let pending = free_path(data_dir, PENDING_PREFIX, stamp);
        match private_dir(&pending) {
            Ok(()) => return Ok(pending),
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(error),
        }
    }
}

/// Carpetas `.apartando-*` que dejó un corte, ordenadas.
pub fn pending_folders(data_dir: &Path) -> io::Result<Vec<PathBuf>> {
    let mut pending = Vec::new();
    let entries = match fs::read_dir(data_dir) {
        Ok(entries) => entries,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(pending),
        Err(error) => return Err(error),
    };
    for entry in entries {
        let entry = entry?;
        let name = entry.file_name();
        if !name.to_string_lossy().starts_with(PENDING_PREFIX) {
            continue;
        }
        let path = entry.path();
        let plain_dir = fs::symlink_metadata(&path)
            .is_ok_and(|meta| meta.is_dir() && !meta.file_type().is_symlink());
        if plain_dir {
            pending.push(path);
        }
    }
    pending.sort();
    Ok(pending)
}

/// Contenido de una carpeta `.apartando-*` dejada por un corte.
pub enum PendingContent {
    /// Tiene al menos una base, un auxiliar de base o `failed-attachments`.
    Relevant,
    /// No tiene nada.
    Empty,
    /// Solo tiene archivos ajenos (por ejemplo `.DS_Store`).
    Other,
}

/// Clasifica una carpeta marcada sin modificar nada.
pub fn pending_content(pending: &Path) -> io::Result<PendingContent> {
    let mut empty = true;
    for entry in fs::read_dir(pending)? {
        let entry = entry?;
        empty = false;
        let name = entry.file_name();
        if let Some(name) = name.to_str() {
            if is_database_file(name) || name == "failed-attachments" {
                return Ok(PendingContent::Relevant);
            }
        }
    }
    Ok(if empty {
        PendingContent::Empty
    } else {
        PendingContent::Other
    })
}

/// Mueve a `pending` las bases y auxiliares que sigan en `data_dir`; si algo falla,
/// devuelve lo movido a su sitio. Devuelve los pares (origen, destino).
pub fn move_databases(
    data_dir: &Path,
    pending: &Path,
    rename: &mut dyn FnMut(&Path, &Path) -> io::Result<()>,
) -> io::Result<Vec<(PathBuf, PathBuf)>> {
    let names = collect(data_dir)?;
    for name in &names {
        if taken(&pending.join(name)) {
            return Err(io::Error::new(
                io::ErrorKind::AlreadyExists,
                "destino ocupado",
            ));
        }
    }
    let mut moved = Vec::new();
    for name in names {
        let from = data_dir.join(&name);
        let to = pending.join(&name);
        match rename(&from, &to) {
            Ok(()) => moved.push((from, to)),
            Err(error) => {
                undo_moves(&moved, rename);
                return Err(error);
            }
        }
    }
    Ok(moved)
}

/// Deshace los renombrados de [`move_databases`], en orden inverso.
pub fn undo_moves(
    moves: &[(PathBuf, PathBuf)],
    rename: &mut dyn FnMut(&Path, &Path) -> io::Result<()>,
) {
    for (from, to) in moves.iter().rev() {
        let _ = rename(to, from);
    }
}

/// Renombra `pending` a `data_dir/sin-clave-<stamp>` (u otro nombre libre) y lo devuelve.
pub fn finish_pending(
    data_dir: &Path,
    pending: &Path,
    rename: &mut dyn FnMut(&Path, &Path) -> io::Result<()>,
) -> io::Result<PathBuf> {
    let stem = pending
        .file_name()
        .and_then(|name| name.to_str())
        .and_then(|name| name.strip_prefix(PENDING_PREFIX))
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "carpeta no marcada"))?;
    let target = free_path(data_dir, DONE_PREFIX, stem);
    rename(pending, &target)?;
    Ok(target)
}

/// Mueve `session.db`, `chats.db` y sus auxiliares a `data_dir/sin-clave-<stamp>` (0700).
pub fn move_aside(data_dir: &Path, stamp: &str) -> io::Result<PathBuf> {
    move_aside_with(data_dir, stamp, &mut rename_no_replace)
}

/// Igual que [`move_aside`], con el renombrado inyectable para pruebas y sin pisar nada.
/// Todo pasa primero por `.apartando-<stamp>`; un fallo en cualquier paso lo devuelve todo.
pub fn move_aside_with(
    data_dir: &Path,
    stamp: &str,
    rename: &mut dyn FnMut(&Path, &Path) -> io::Result<()>,
) -> io::Result<PathBuf> {
    let pending = create_pending(data_dir, stamp)?;
    let moved = match move_databases(data_dir, &pending, rename) {
        Ok(moved) => moved,
        Err(error) => {
            let _ = fs::remove_dir(&pending);
            return Err(error);
        }
    };
    match finish_pending(data_dir, &pending, rename) {
        Ok(target) => Ok(target),
        Err(error) => {
            undo_moves(&moved, rename);
            let _ = fs::remove_dir(&pending);
            Err(error)
        }
    }
}

/// Marca UTC del apartado con la forma `20261226T201500Z`.
pub fn utc_stamp() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_secs() as i64);
    format_utc(secs)
}

fn format_utc(secs: i64) -> String {
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    let (hour, minute, second) = (rem / 3_600, (rem % 3_600) / 60, rem % 60);
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400;
    let year = if month <= 2 { year + 1 } else { year };
    format!("{year:04}{month:02}{day:02}T{hour:02}{minute:02}{second:02}Z")
}

#[cfg(test)]
#[path = "storage_reset_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "storage_reset_fallback_tests.rs"]
mod fallback_tests;
