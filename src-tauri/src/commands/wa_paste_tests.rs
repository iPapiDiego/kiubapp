use super::*;

const PNG: &[u8] = &[
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x02, 0x00, 0x00, 0x00, 0x02, 0x08, 0x02, 0x00, 0x00, 0x00, 0xfd, 0xd4, 0x9a,
    0x73, 0x00, 0x00, 0x00, 0x09, 0x70, 0x48, 0x59, 0x73, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00,
    0x01, 0x00, 0x4f, 0x25, 0xc4, 0xd6, 0x00, 0x00, 0x00, 0x10, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c,
    0x63, 0xfc, 0xc3, 0x00, 0x02, 0x2c, 0x60, 0x92, 0x01, 0x00, 0x0d, 0x04, 0x01, 0x02, 0xbf, 0x50,
    0x15, 0xb3, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
];

fn jpeg(width: u16, height: u16) -> Vec<u8> {
    let mut out = vec![0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x04, 0x00, 0x00];
    out.extend_from_slice(&[0xFF, 0xC0, 0x00, 0x11, 0x08]);
    out.extend_from_slice(&height.to_be_bytes());
    out.extend_from_slice(&width.to_be_bytes());
    out.extend_from_slice(&[0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x00, 0x03, 0x11, 0x00]);
    out.extend_from_slice(&[0xFF, 0xDA, 0x00, 0x02, 0xFF, 0xD9]);
    out
}

fn webp(chunk: &[u8; 4], data: &[u8]) -> Vec<u8> {
    let riff_size = 12 + data.len() + (data.len() & 1);
    let mut out = Vec::with_capacity(riff_size + 8);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(riff_size as u32).to_le_bytes());
    out.extend_from_slice(b"WEBP");
    out.extend_from_slice(chunk);
    out.extend_from_slice(&(data.len() as u32).to_le_bytes());
    out.extend_from_slice(data);
    if data.len() & 1 == 1 {
        out.push(0);
    }
    out
}

fn webp_vp8(width: u16, height: u16) -> Vec<u8> {
    let mut data = vec![0xD0, 0x01, 0x00, 0x9D, 0x01, 0x2A];
    data.extend_from_slice(&(width & 0x3FFF).to_le_bytes());
    data.extend_from_slice(&(height & 0x3FFF).to_le_bytes());
    webp(b"VP8 ", &data)
}

fn webp_vp8l(width: u32, height: u32) -> Vec<u8> {
    let bits = ((width - 1) & 0x3FFF) | (((height - 1) & 0x3FFF) << 14);
    let mut data = vec![0x2F];
    data.extend_from_slice(&bits.to_le_bytes());
    webp(b"VP8L", &data)
}

fn webp_vp8x(width: u32, height: u32) -> Vec<u8> {
    let w = (width - 1).to_le_bytes();
    let h = (height - 1).to_le_bytes();
    let data = [0u8, 0, 0, 0, w[0], w[1], w[2], h[0], h[1], h[2]];
    webp(b"VP8X", &data)
}

fn png_with(out: &mut [u8], offset: usize, value: u32) {
    out[offset..offset + 4].copy_from_slice(&value.to_be_bytes());
}

struct Fixture {
    root: PathBuf,
    state: DroppedFiles,
}

impl Fixture {
    fn new() -> Self {
        let root = std::env::temp_dir()
            .canonicalize()
            .unwrap()
            .join(format!("wa-paste-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();
        let state = DroppedFiles::default();
        state.init(&root);
        state
            .lock()
            .set_scope(true, Some("a@s.whatsapp.net".into()));
        Self { root, state }
    }

    fn root_dir(&self) -> PathBuf {
        self.state.lock().root().unwrap()
    }

    fn staged(&self) -> usize {
        fs::read_dir(self.root.join("wa-media/staged")).map_or(0, |dir| dir.count())
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}

#[test]
fn validates_real_images_and_reasonable_dimensions() {
    assert_eq!(validate_image(PNG), Ok(ImageFormat::Png));
    assert_eq!(validate_image(&jpeg(2, 2)), Ok(ImageFormat::Jpeg));
    assert_eq!(validate_image(&webp_vp8(2, 2)), Ok(ImageFormat::Webp));
    assert_eq!(validate_image(&webp_vp8l(3, 2)), Ok(ImageFormat::Webp));
    assert_eq!(validate_image(&webp_vp8x(4, 5)), Ok(ImageFormat::Webp));
    for (format, mime, ext) in [
        (ImageFormat::Png, "image/png", "png"),
        (ImageFormat::Jpeg, "image/jpeg", "jpg"),
        (ImageFormat::Webp, "image/webp", "webp"),
    ] {
        assert_eq!(format.mime(), mime);
        assert_eq!(format.extension(), ext);
    }
    for bad in [
        b"GIF89a".as_slice(),
        b"not an image",
        &PNG[..20],
        &[0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x04, 0x00, 0x00],
        b"RIFF\x10\x00\x00\x00WEBP",
    ] {
        assert!(
            matches!(
                validate_image(bad),
                Err(AttachmentProblem::UnsupportedFormat)
            ),
            "debió rechazar {bad:?}"
        );
    }
    let mut zero = PNG.to_vec();
    png_with(&mut zero, 16, 0);
    assert_eq!(
        validate_image(&zero),
        Err(AttachmentProblem::UnsupportedFormat)
    );
    let mut side = PNG.to_vec();
    png_with(&mut side, 16, 20_000);
    assert_eq!(
        validate_image(&side),
        Err(AttachmentProblem::UnsupportedFormat)
    );
    let mut pixels = PNG.to_vec();
    png_with(&mut pixels, 16, 8_000);
    png_with(&mut pixels, 20, 8_000);
    assert_eq!(
        validate_image(&pixels),
        Err(AttachmentProblem::UnsupportedFormat)
    );
    let mut allowed = PNG.to_vec();
    png_with(&mut allowed, 16, 8_000);
    png_with(&mut allowed, 20, 6_000);
    assert_eq!(validate_image(&allowed), Ok(ImageFormat::Png));
    let mut huge_jpeg = jpeg(2, 2);
    huge_jpeg[13..15].copy_from_slice(&20_000u16.to_be_bytes());
    assert_eq!(
        validate_image(&huge_jpeg),
        Err(AttachmentProblem::UnsupportedFormat)
    );
    let large = vec![0u8; MAX_PASTE_BYTES as usize + 1];
    assert_eq!(validate_image(&large), Err(AttachmentProblem::TooLarge(64)));
}

#[test]
fn stages_a_private_copy_and_removes_it_with_the_batch() {
    let fx = Fixture::new();
    let root = fx.root_dir();
    let item = prepare_image(PNG, Some(&root)).unwrap();
    let path = item.path.clone();
    assert_eq!(fs::read(&path).unwrap(), PNG);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = |p: &Path| fs::metadata(p).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode(&path), 0o600);
        assert_eq!(mode(path.parent().unwrap()), 0o700);
        assert_eq!(mode(path.parent().unwrap().parent().unwrap()), 0o700);
    }
    fx.state.lock().add(vec![item]);
    let batch = fx.state.lock().batch_id.clone().unwrap();
    let list = fx.state.lock().list();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0]["kind"], "image");
    assert_eq!(list[0]["size"], 94);
    assert_eq!(list[0]["preview"]["mime"], "image/png");
    assert!(list[0]["name"]
        .as_str()
        .unwrap()
        .starts_with("imagen-pegada."));
    assert!(list[0].get("path").is_none());
    assert_eq!(fx.staged(), 1);
    assert!(fx.state.lock().remove(&batch, 0));
    assert!(!path.exists());
    assert_eq!(fx.staged(), 0);
}

#[test]
fn rejects_invalid_or_oversized_content_without_copying() {
    let fx = Fixture::new();
    let root = fx.root_dir();
    assert!(matches!(
        prepare_image(b"no es imagen", Some(&root)),
        Err(PasteError::Rejected(AttachmentProblem::UnsupportedFormat))
    ));
    let large = vec![0u8; MAX_PASTE_BYTES as usize + 1];
    assert!(matches!(
        prepare_image(&large, Some(&root)),
        Err(PasteError::Rejected(AttachmentProblem::TooLarge(64)))
    ));
    let mut huge = PNG.to_vec();
    png_with(&mut huge, 16, 20_000);
    png_with(&mut huge, 20, 20_000);
    assert!(matches!(
        prepare_image(&huge, Some(&root)),
        Err(PasteError::Rejected(AttachmentProblem::UnsupportedFormat))
    ));
    assert!(matches!(prepare_image(PNG, None), Err(PasteError::Failed)));
    assert_eq!(fx.staged(), 0);
}

#[test]
fn removes_copy_on_batch_change_and_purge_but_keeps_on_failed_send() {
    let fx = Fixture::new();
    let root = fx.root_dir();
    let item = prepare_image(PNG, Some(&root)).unwrap();
    let path = item.path.clone();
    fx.state.lock().add(vec![item]);
    let batch = fx.state.lock().batch_id.clone().unwrap();
    let rev = fx.state.lock().purge_rev;
    let taken = fx.state.lock().take(&batch, 0).unwrap();
    let outgoing = Outgoing {
        item: taken,
        chat_jid: "a@s.whatsapp.net".into(),
        caption: None,
        reply_to: None,
        client_id: "c1".into(),
        mentions: Vec::new(),
    };
    fx.state.lock().stash(outgoing, rev);
    assert!(path.exists(), "un envío fallido conserva la copia");
    let retry = fx.state.lock().take_retry("c1").unwrap();
    fx.state.lock().stash(retry, rev);
    fx.state.lock().discard("c1");
    assert!(!path.exists());

    let item = prepare_image(PNG, Some(&root)).unwrap();
    let path = item.path.clone();
    fx.state.lock().add(vec![item]);
    fx.state.lock().clear_batch();
    assert!(!path.exists());

    let item = prepare_image(PNG, Some(&root)).unwrap();
    let path = item.path.clone();
    fx.state.lock().add(vec![item]);
    fx.state
        .lock()
        .set_scope(true, Some("b@s.whatsapp.net".into()));
    assert!(!path.exists());

    fx.state
        .lock()
        .set_scope(true, Some("a@s.whatsapp.net".into()));
    let item = prepare_image(PNG, Some(&root)).unwrap();
    let path = item.path.clone();
    fx.state.lock().add(vec![item]);
    let rev = fx.state.lock().purge_rev;
    let batch = fx.state.lock().batch_id.clone().unwrap();
    let taken = fx.state.lock().take(&batch, 0).unwrap();
    let outgoing = Outgoing {
        item: taken,
        chat_jid: "a@s.whatsapp.net".into(),
        caption: None,
        reply_to: None,
        client_id: "c2".into(),
        mentions: Vec::new(),
    };
    fx.state.purge();
    fx.state.lock().stash(outgoing, rev);
    assert!(!path.exists());
    assert!(!root.exists());
}

#[test]
fn only_pastes_into_the_active_writable_chat_and_matching_batch() {
    let fx = Fixture::new();
    let root = fx.root_dir();
    let item = prepare_image(PNG, Some(&root)).unwrap();
    let mut state = fx.state.lock();
    state.set_scope(true, Some("123@s.whatsapp.net".into()));
    assert!(paste_scope_valid(&state, "123@s.whatsapp.net", None));
    state.add(vec![item]);
    let batch = state.batch_id.clone().unwrap();
    assert!(paste_scope_valid(
        &state,
        "123@s.whatsapp.net",
        Some(&batch)
    ));
    assert!(!paste_scope_valid(
        &state,
        "123@s.whatsapp.net",
        Some("otro")
    ));
    assert!(!paste_scope_valid(&state, "456@s.whatsapp.net", None));
    assert!(!paste_scope_valid(&state, "123@newsletter", None));
    assert!(!paste_scope_valid(&state, "123@broadcast", None));
    state.active = false;
    assert!(!paste_scope_valid(
        &state,
        "123@s.whatsapp.net",
        Some(&batch)
    ));
}

#[cfg(target_os = "macos")]
#[test]
fn converts_macos_tiff_to_png_and_stages_it() {
    let fx = Fixture::new();
    let png_path = fx.root.join("source.png");
    let tiff_path = fx.root.join("source.tiff");
    fs::write(&png_path, PNG).unwrap();
    let status = std::process::Command::new("/usr/bin/sips")
        .args(["-s", "format", "tiff"])
        .arg(&png_path)
        .arg("--out")
        .arg(&tiff_path)
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .unwrap();
    assert!(status.success());
    let bytes = fs::read(&tiff_path).unwrap();
    assert!(is_tiff(&bytes));
    let root = fx.root_dir();
    let item = prepare_image(&bytes, Some(&root)).unwrap();
    assert_eq!(item.kind, "image");
    assert!(fs::read(&item.path)
        .unwrap()
        .starts_with(b"\x89PNG\r\n\x1a\n"));
    fx.state.lock().add(vec![item]);
    let list = fx.state.lock().list();
    assert_eq!(list[0]["preview"]["mime"], "image/png");
}

#[cfg(not(target_os = "macos"))]
#[test]
fn rejects_tiff_outside_macos() {
    let fx = Fixture::new();
    let root = fx.root_dir();
    let tiff = [b'I', b'I', 42, 0, 8, 0, 0, 0];
    assert!(matches!(
        prepare_image(&tiff, Some(&root)),
        Err(PasteError::Rejected(AttachmentProblem::UnsupportedFormat))
    ));
    assert_eq!(fx.staged(), 0);
}
