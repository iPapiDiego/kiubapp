//! Vigía de arranque (Linux): una marca en disco que solo borra la interfaz cuando se ha
//! pintado y sigue viva. Si queda, el siguiente arranque abre en modo seguro.

use std::path::Path;

const MARK: &str = "arranque.pendiente";

/// El arranque anterior no llegó a confirmarse.
pub fn previous_failed(dir: &Path) -> bool {
    dir.join(MARK).exists()
}

/// Lo llama solo la instancia principal, antes de crear la ventana.
pub fn begin(dir: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(dir)?;
    std::fs::write(dir.join(MARK), b"")
}

/// La interfaz está pintada y viva.
pub fn confirm(dir: &Path) -> std::io::Result<()> {
    match std::fs::remove_file(dir.join(MARK)) {
        Err(error) if error.kind() != std::io::ErrorKind::NotFound => Err(error),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn la_marca_solo_desaparece_al_confirmar() -> std::io::Result<()> {
        let dir = std::env::temp_dir().join(format!("kiub-startup-{}", std::process::id()));
        confirm(&dir)?;
        assert!(!previous_failed(&dir));
        begin(&dir)?;
        assert!(previous_failed(&dir));
        confirm(&dir)?;
        assert!(!previous_failed(&dir));
        std::fs::remove_dir_all(&dir)
    }
}
