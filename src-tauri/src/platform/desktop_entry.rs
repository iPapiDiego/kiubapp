//! Entrada `.desktop` del usuario (Linux) para el nombre y el icono personalizados.
//! Nunca toca los archivos del paquete: los tapa desde la carpeta del usuario.

use std::{fs, io, path::Path};

/// Marca de las entradas escritas por la app; solo esas se borran al restaurar.
const MARK: &str = "X-KiubApp-Custom=true";

pub struct DesktopEntry<'a> {
    pub name: &'a str,
    pub exec: &'a str,
    pub icon: &'a str,
}

fn escape(value: &str) -> String {
    value.replace('\\', "\\\\")
}

/// Ruta entrecomillada según las reglas de `Exec`.
fn quote_exec(path: &str) -> String {
    let mut quoted = String::from("\"");
    for c in path.chars() {
        if matches!(c, '"' | '`' | '$' | '\\') {
            quoted.push('\\');
        }
        quoted.push(c);
    }
    quoted.push('"');
    escape(&quoted).replace('%', "%%")
}

fn ours(path: &Path) -> bool {
    fs::read_to_string(path).is_ok_and(|text| text.lines().any(|line| line == MARK))
}

pub fn write_entry(apps: &Path, file: &str, entry: &DesktopEntry<'_>) -> io::Result<()> {
    fs::create_dir_all(apps)?;
    let path = apps.join(file);
    if path.exists() && !ours(&path) {
        fs::copy(&path, apps.join(format!("{file}.original")))?;
    }
    let exec = quote_exec(entry.exec);
    let text = format!(
        "[Desktop Entry]\nType=Application\nName={}\nExec={exec}\nIcon={}\nStartupWMClass=whatsapp-app\nCategories=Network;InstantMessaging;\nTerminal=false\nActions=modo-seguro;\n{MARK}\n\n[Desktop Action modo-seguro]\nName=Abrir en modo seguro\nExec={exec} --modo-seguro\n",
        escape(entry.name),
        escape(entry.icon),
    );
    fs::write(path, text)
}

pub fn restore_entry(apps: &Path, file: &str) -> io::Result<()> {
    let path = apps.join(file);
    if !ours(&path) {
        return Ok(());
    }
    let original = apps.join(format!("{file}.original"));
    if original.exists() {
        fs::rename(original, path)
    } else {
        fs::remove_file(path)
    }
}

#[cfg(test)]
#[path = "desktop_entry_tests.rs"]
mod tests;
