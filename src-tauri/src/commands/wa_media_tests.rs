use super::*;

fn fixture() -> PathBuf {
    let path = std::env::temp_dir()
        .canonicalize()
        .unwrap()
        .join(format!("wa-media-test-{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&path).unwrap();
    path
}
#[test]
fn validates_paths_and_symlinks() {
    let root = fixture();
    let inside = root.join("one.pdf");
    fs::write(&inside, b"%PDF-1.4 fixture").unwrap();
    assert!(checked_cache_file(&inside, &root).is_ok());
    let traversal = root.join("..").join("one.pdf");
    assert!(checked_cache_file(&traversal, &root).is_err());
    let outside = fixture();
    let external = outside.join("one.pdf");
    fs::write(&external, b"%PDF-1.4").unwrap();
    assert!(checked_cache_file(&external, &root).is_err());
    #[cfg(unix)]
    {
        let link = root.join("link.pdf");
        std::os::unix::fs::symlink(&external, &link).unwrap();
        assert!(checked_cache_file(&link, &root).is_err());
        assert!(!valid_attachment(&link, "document"));
        let dir_link = root.join("linked-dir");
        std::os::unix::fs::symlink(&outside, &dir_link).unwrap();
        assert!(checked_cache_file(&dir_link.join("one.pdf"), &root).is_err());
    }
    fs::remove_dir_all(root).unwrap();
    fs::remove_dir_all(outside).unwrap();
}
#[test]
fn blocks_types_and_sizes() {
    let root = fixture();
    let p = root.join("script.sh");
    fs::write(&p, b"#!/bin/sh").unwrap();
    assert!(!valid_attachment(&p, "document"));
    let large = root.join("large.png");
    let f = fs::File::create(&large).unwrap();
    f.set_len(64 * 1024 * 1024 + 1).unwrap();
    assert!(!valid_attachment(&large, "image"));
    let doc = root.join("report.pdf");
    fs::write(&doc, b"%PDF-1.7").unwrap();
    assert!(valid_attachment(&doc, "document"));
    assert!(safe_document(&doc, "application/pdf"));
    assert!(!safe_document(&doc, "text/html"));
    fs::remove_dir_all(root).unwrap();
}
#[test]
fn media_file_url_encodes_paths_like_convert_file_src() {
    let base = asset_origin();
    let plain = asset_file_url(Path::new("/home/me/my-file (1).mp4")).unwrap();
    assert_eq!(plain, format!("{base}/%2Fhome%2Fme%2Fmy-file%20(1).mp4"));
    let accented = asset_file_url(Path::new("/Users/ana/wa-media/Canción ñandú.jpg")).unwrap();
    assert_eq!(
        accented,
        format!("{base}/%2FUsers%2Fana%2Fwa-media%2FCanci%C3%B3n%20%C3%B1and%C3%BA.jpg")
    );
    #[cfg(not(any(windows, target_os = "android")))]
    assert_eq!(base, "asset://localhost");
    #[cfg(any(windows, target_os = "android"))]
    assert_eq!(base, "http://asset.localhost");
}
#[test]
fn validates_gallery_bounds() {
    let mut p = GalleryParams {
        kinds: vec!["image".into()],
        chat_jid: None,
        before: None,
        limit: 100,
    };
    assert!(p.valid());
    p.limit = 101;
    assert!(!p.valid());
    p.limit = 1;
    p.kinds = vec!["script".into()];
    assert!(!p.valid());
    p.kinds = vec!["image".into()];
    p.before = Some("x".repeat(2049));
    assert!(!p.valid());
}
#[test]
fn channels_and_broadcasts_are_read_only_in_media_commands() {
    for jid in ["123@newsletter", "123@broadcast"] {
        let p = GalleryParams {
            kinds: vec!["image".into()],
            chat_jid: Some(jid.into()),
            before: None,
            limit: 100,
        };
        assert!(p.valid());
        assert!(validate_target(jid, "m1").is_ok());
        assert!(validate_writable_target(jid, "m1").is_err());
        assert!(!valid_send(
            jid,
            "image",
            &None,
            &None,
            "550e8400-e29b-41d4-a716-446655440000"
        ));
    }
}
