use super::super::load_items;
use super::*;

const PNG: &[u8] = &[
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x02, 0x00, 0x00, 0x00, 0x02, 0x08, 0x02, 0x00, 0x00, 0x00, 0xfd, 0xd4, 0x9a,
    0x73, 0x00, 0x00, 0x00, 0x09, 0x70, 0x48, 0x59, 0x73, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00,
    0x01, 0x00, 0x4f, 0x25, 0xc4, 0xd6, 0x00, 0x00, 0x00, 0x10, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c,
    0x63, 0xfc, 0xc3, 0x00, 0x02, 0x2c, 0x60, 0x92, 0x01, 0x00, 0x0d, 0x04, 0x01, 0x02, 0xbf, 0x50,
    0x15, 0xb3, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
];

struct Fixture {
    root: PathBuf,
    state: DroppedFiles,
}

impl Fixture {
    fn new() -> Self {
        let root = std::env::temp_dir()
            .canonicalize()
            .unwrap()
            .join(format!("wa-paste-files-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();
        let state = DroppedFiles::default();
        state.init(&root);
        state
            .lock()
            .set_scope(true, Some("123@s.whatsapp.net".into()));
        Self { root, state }
    }

    fn image(&self, name: &str) -> PathBuf {
        let path = self.root.join(name);
        fs::write(&path, PNG).unwrap();
        path
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}

#[test]
fn file_uris_decode_only_local_paths_with_spaces_and_accents() {
    let decode = super::clipboard::decode_file_uri;
    assert_eq!(
        decode("file:///home/ana/Mis%20Fotos/Canci%C3%B3n%20%C3%B1.png"),
        Some(PathBuf::from("/home/ana/Mis Fotos/Canción ñ.png"))
    );
    assert_eq!(
        decode("file:///tmp/Archivo con espacios ñ.jpg"),
        Some(PathBuf::from("/tmp/Archivo con espacios ñ.jpg"))
    );
    assert_eq!(
        decode("file://localhost/tmp/a%20b.webp"),
        Some(PathBuf::from("/tmp/a b.webp"))
    );
    assert_eq!(decode("file://remotehost/tmp/a.png"), None);
    assert_eq!(decode("https://example.com/a.png"), None);
    assert_eq!(decode("file:///tmp/a%ZZ.png"), None);
    assert_eq!(decode("file:///tmp/a%00b.png"), None);
    assert_eq!(decode("file:///tmp/a%2"), None);
    assert_eq!(decode("file:///tmp"), Some(PathBuf::from("/tmp")));
}

#[test]
fn uri_lists_parse_gnome_and_standard_with_multiple_files() {
    let list = super::clipboard::parse_uri_list(
        "# comentario\r\nfile:///tmp/Mis%20Fotos/uno.png\r\n\r\nfile:///tmp/tilde%20%C3%B1.jpg\r\nhttps://example.com/x.png\r\n",
    );
    assert_eq!(
        list.paths,
        vec![
            PathBuf::from("/tmp/Mis Fotos/uno.png"),
            PathBuf::from("/tmp/tilde ñ.jpg"),
        ]
    );
    assert_eq!(list.invalid, 0);

    let remote = super::clipboard::parse_uri_list("file://remotehost/tmp/x.png\r\n");
    assert!(remote.paths.is_empty());
    assert_eq!(remote.invalid, 1);

    let gnome = super::clipboard::parse_gnome_copied_files(
        "copy\nfile:///tmp/Mis%20Fotos/uno.png\nfile:///tmp/dos%20dos.png\n",
    );
    assert_eq!(
        gnome.paths,
        vec![
            PathBuf::from("/tmp/Mis Fotos/uno.png"),
            PathBuf::from("/tmp/dos dos.png"),
        ]
    );
    assert_eq!(gnome.invalid, 0);

    let cut = super::clipboard::parse_gnome_copied_files("cut\nfile:///tmp/tres.png\n");
    assert_eq!(cut.paths, vec![PathBuf::from("/tmp/tres.png")]);
    assert_eq!(cut.invalid, 0);

    let bad = super::clipboard::parse_gnome_copied_files("copy\nhttps://example.com/a.png\n");
    assert!(bad.paths.is_empty());
    assert_eq!(bad.invalid, 1);
}

#[test]
fn copied_files_use_existing_validation_and_cap_at_twenty() {
    let fx = Fixture::new();
    let staged = fx.state.lock().root();
    let paths: Vec<PathBuf> = (0..25)
        .map(|index| fx.image(&format!("foto {index}.png")))
        .collect();
    let loaded = load_items(&paths, Some("image"), 20, staged.as_deref());
    assert_eq!(loaded.items.len(), 20);
    assert_eq!(loaded.selected, 25);
    assert!(loaded.rejected.is_empty());

    let special = fx.image("foto con espacios ñ.png");
    let loaded = load_items(
        std::slice::from_ref(&special),
        Some("image"),
        20,
        staged.as_deref(),
    );
    assert_eq!(loaded.items.len(), 1);
    assert_eq!(loaded.selected, 1);
    assert!(loaded.rejected.is_empty());
    fx.state.lock().add(loaded.items);
    let list = fx.state.lock().list();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0]["name"], "foto con espacios ñ.png");
    assert_eq!(list[0]["preview"]["mime"], "image/png");
    assert!(list[0].get("path").is_none());

    let document = fx.root.join("informe.pdf");
    fs::write(&document, b"%PDF-1.7 fixture").unwrap();
    let loaded = load_items(&[document], Some("image"), 20, staged.as_deref());
    assert!(loaded.items.is_empty());
    assert_eq!(loaded.selected, 1);
    assert_eq!(loaded.rejected.len(), 1);
    assert_eq!(loaded.rejected[0].code, "media_unsupported_format");

    let empty = fx.root.join("vacia.png");
    fs::write(&empty, b"").unwrap();
    let loaded = load_items(&[empty], Some("image"), 20, staged.as_deref());
    assert!(loaded.items.is_empty());
    assert_eq!(loaded.rejected.len(), 1);
    assert_eq!(loaded.rejected[0].code, "media_unsupported_format");
    fx.state.purge();
}

#[test]
fn text_fallback_reply_has_no_files_or_selection() {
    let reply = text_reply("texto rescatado".into());
    assert_eq!(reply["text"], "texto rescatado");
    assert_eq!(reply["selected"], 0);
    assert!(reply["files"].as_array().is_some_and(Vec::is_empty));
    assert!(reply["rejected"].as_array().is_some_and(Vec::is_empty));
}

#[test]
fn tiff_memory_limit_is_256_mib_but_final_limit_stays_64_mib() {
    assert_eq!(MAX_PASTE_BYTES, 64 * 1024 * 1024);
    assert_eq!(MAX_TIFF_BYTES, 256 * 1024 * 1024);
    assert!(tiff_input_allowed(81 * 1024 * 1024));
    assert!(tiff_input_allowed(MAX_TIFF_BYTES));
    assert!(!tiff_input_allowed(MAX_TIFF_BYTES + 1));
    let big_png = vec![0u8; MAX_PASTE_BYTES as usize + 1];
    assert_eq!(
        validate_image(&big_png),
        Err(AttachmentProblem::TooLarge(64))
    );
}

#[cfg(target_os = "macos")]
#[test]
fn tiff_over_64_mib_is_not_rejected_before_conversion() {
    let mut bytes = vec![0u8; 65 * 1024 * 1024];
    bytes[..4].copy_from_slice(b"II*\0");
    assert!(matches!(
        normalized(&bytes),
        Err(AttachmentProblem::UnsupportedFormat)
    ));
}
