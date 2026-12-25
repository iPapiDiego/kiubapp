//! Copia atómica tras la confirmación nativa de sobrescritura.
use crate::utils::error::{AppError, AppResult};
use std::{
    fs::{self, OpenOptions},
    io::Write,
    path::{Component, Path},
};
fn invalid() -> AppError {
    AppError::InvalidInput("Destino no permitido".into())
}

/// Bytes máximos del nombre sugerido (los sistemas de archivos admiten 255).
const MAX_NAME: usize = 200;

/// Nombre que propone «Guardar como» a partir del que puso el remitente: último
/// componente, sin control ni marcas de dirección, sin punto inicial y acotado.
pub(super) fn suggested_name(original: Option<&str>, source: &Path) -> String {
    let last = original
        .unwrap_or("")
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("");
    let clean: String = last
        .chars()
        .filter(|c| {
            !c.is_control()
                && !matches!(c, '\u{061c}' | '\u{200e}' | '\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
        })
        .collect();
    let name = clean.trim_matches(|c: char| c == '.' || c.is_whitespace());
    if name.is_empty() {
        return match source.extension().and_then(|e| e.to_str()) {
            Some(extension) if extension != "bin" => format!("archivo.{extension}"),
            _ => "archivo".into(),
        };
    }
    if name.len() <= MAX_NAME {
        return name.into();
    }
    let extension = name
        .rfind('.')
        .map(|dot| &name[dot..])
        .filter(|extension| extension.len() <= 16)
        .unwrap_or("");
    let mut end = MAX_NAME - extension.len();
    while !name.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}{extension}", &name[..end])
}

pub(super) fn save_confirmed(source: &Path, target: &Path, cache_root: &Path) -> AppResult<()> {
    if !target.is_absolute() || target.components().any(|c| c == Component::ParentDir) {
        return Err(invalid());
    }
    let source = super::wa_media::checked_cache_file(source, cache_root)?;
    let parent = target.parent().ok_or_else(invalid)?;
    if parent
        .ancestors()
        .any(|p| fs::symlink_metadata(p).map_or(true, |m| m.file_type().is_symlink()))
    {
        return Err(invalid());
    }
    let parent = parent.canonicalize().map_err(|_| invalid())?;
    let root = cache_root.canonicalize().map_err(|_| invalid())?;
    if parent.starts_with(&root) {
        return Err(invalid());
    };
    let name = target.file_name().ok_or_else(invalid)?;
    let destination = parent.join(name);
    match fs::symlink_metadata(&destination) {
        Ok(m) if !m.file_type().is_file() => return Err(invalid()),
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(invalid()),
        _ => {}
    }
    let temp = parent.join(format!(".wa-save-{}", uuid::Uuid::new_v4()));
    let result = (|| {
        let mut out = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp)
            .map_err(|_| invalid())?;
        let mut input = fs::File::open(&source).map_err(|_| invalid())?;
        std::io::copy(&mut input, &mut out).map_err(|_| invalid())?;
        out.flush().map_err(|_| invalid())?;
        drop(out);
        if fs::symlink_metadata(&destination).is_ok_and(|m| !m.file_type().is_file()) {
            return Err(invalid());
        };
        fs::rename(&temp, &destination).map_err(|_| invalid())?;
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(temp);
    }
    result
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn overwrites_only_safe_destinations() {
        let base = std::env::temp_dir()
            .canonicalize()
            .unwrap()
            .join(format!("wa-save-{}", uuid::Uuid::new_v4()));
        let cache = base.join("cache");
        fs::create_dir_all(&cache).unwrap();
        let source = cache.join("source");
        fs::write(&source, b"new").unwrap();
        let dest = base.join("dest");
        fs::write(&dest, b"old").unwrap();
        save_confirmed(&source, &dest, &cache).unwrap();
        assert_eq!(fs::read(&dest).unwrap(), b"new");
        assert!(save_confirmed(&source, &cache.join("other"), &cache).is_err());
        #[cfg(unix)]
        {
            let link = base.join("link");
            std::os::unix::fs::symlink(&dest, &link).unwrap();
            assert!(save_confirmed(&source, &link, &cache).is_err());
            assert_eq!(fs::read(&dest).unwrap(), b"new");
        }
        fs::remove_dir_all(base).unwrap();
    }
}
