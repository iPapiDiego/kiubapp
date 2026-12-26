use super::*;

fn temp_dir() -> PathBuf {
    let path = std::env::temp_dir()
        .canonicalize()
        .unwrap()
        .join(format!("wa-formats-{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&path).unwrap();
    path
}

fn fixture(dir: &Path, name: &str, contents: &[u8]) -> PathBuf {
    let path = dir.join(name);
    fs::write(&path, contents).unwrap();
    path
}

#[test]
fn permits_zip_markdown_and_json_documents() {
    let root = temp_dir();
    for (name, contents) in [
        ("copia.zip", &b"PK\x03\x04 synthetic zip"[..]),
        ("notas.md", &b"# Notas\n"[..]),
        ("datos.json", &b"{\"ok\":true}"[..]),
    ] {
        let path = fixture(&root, name, contents);
        assert!(valid_attachment(&path, "document"), "{name}");
    }
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn keeps_blocking_executables_scripts_and_html() {
    let root = temp_dir();
    for name in [
        "script.sh",
        "app.command",
        "tool.exe",
        "code.js",
        "page.html",
        "page.htm",
        "run.bat",
        "pkg.dmg",
        "app.desktop",
        "lib.jar",
    ] {
        let path = fixture(&root, name, b"contenido");
        assert!(!valid_attachment(&path, "document"), "{name}");
    }
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn permits_audio_and_video_extensions() {
    let root = temp_dir();
    for (name, kind) in [
        ("nota.m4a", "audio"),
        ("voz.mp3", "audio"),
        ("voz.wav", "audio"),
        ("voz.ogg", "audio"),
        ("clip.mov", "video"),
        ("clip.mp4", "video"),
    ] {
        let path = fixture(&root, name, b"contenido");
        assert!(valid_attachment(&path, kind), "{name}");
    }
    fs::remove_dir_all(root).unwrap();
}
