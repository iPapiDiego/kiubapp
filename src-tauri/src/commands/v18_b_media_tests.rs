use super::super::document::{safe_document, MAX_OOXML_CENTRAL_DIRECTORY};
use super::super::{open_extension, openable_path};
use super::*;
use serde_json::json;

const DOCX: &str = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const XLSX: &str = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const PPTX: &str = "application/vnd.openxmlformats-officedocument.presentationml.presentation";

fn temp_dir() -> PathBuf {
    let path = std::env::temp_dir()
        .canonicalize()
        .unwrap()
        .join(format!("v18-b-media-{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&path).unwrap();
    path
}

fn make_zip(entries: &[(&str, &[u8])]) -> Vec<u8> {
    let mut out = Vec::new();
    let mut offsets = Vec::new();
    for (name, data) in entries {
        offsets.push(out.len() as u32);
        out.extend_from_slice(&0x0403_4b50u32.to_le_bytes());
        out.extend_from_slice(&20u16.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(&0u32.to_le_bytes());
        out.extend_from_slice(&(data.len() as u32).to_le_bytes());
        out.extend_from_slice(&(data.len() as u32).to_le_bytes());
        out.extend_from_slice(&(name.len() as u16).to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(name.as_bytes());
        out.extend_from_slice(data);
    }
    let cd_start = out.len() as u32;
    for ((name, data), offset) in entries.iter().zip(offsets.iter()) {
        out.extend_from_slice(&0x0201_4b50u32.to_le_bytes());
        out.extend_from_slice(&20u16.to_le_bytes());
        out.extend_from_slice(&20u16.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(&0u32.to_le_bytes());
        out.extend_from_slice(&(data.len() as u32).to_le_bytes());
        out.extend_from_slice(&(data.len() as u32).to_le_bytes());
        out.extend_from_slice(&(name.len() as u16).to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(&0u32.to_le_bytes());
        out.extend_from_slice(&offset.to_le_bytes());
        out.extend_from_slice(name.as_bytes());
    }
    let cd_size = out.len() as u32 - cd_start;
    out.extend_from_slice(&0x0605_4b50u32.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out.extend_from_slice(&(entries.len() as u16).to_le_bytes());
    out.extend_from_slice(&(entries.len() as u16).to_le_bytes());
    out.extend_from_slice(&cd_size.to_le_bytes());
    out.extend_from_slice(&cd_start.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out
}

fn fixture(dir: &Path, name: &str, data: &[u8]) -> PathBuf {
    let path = dir.join(name);
    fs::write(&path, data).unwrap();
    path
}

#[test]
fn opens_ooxml_zip_with_content_types_and_no_macros() {
    let root = temp_dir();
    let valid = make_zip(&[
        ("[Content_Types].xml", b"<Types/>"),
        ("word/document.xml", b"<w:document/>"),
    ]);
    for (name, mime) in [("abc.docx", DOCX), ("abc.xlsx", XLSX), ("abc.pptx", PPTX)] {
        let path = fixture(&root, name, &valid);
        assert!(safe_document(&path, mime), "{name} {mime}");
        assert_eq!(openable_path(&path, mime).unwrap(), path, "{name}");
    }
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn rejects_ooxml_without_content_types_macros_or_path_mismatch() {
    let root = temp_dir();
    let no_types = make_zip(&[("word/document.xml", b"<w:document/>")]);
    assert!(!safe_document(&fixture(&root, "a.docx", &no_types), DOCX));
    for macro_name in ["word/vbaProject.bin", "xl/VBAPROJECT.BIN", "vbaProject.bin"] {
        let with_macro = make_zip(&[("[Content_Types].xml", b"<Types/>"), (macro_name, b"MZ")]);
        assert!(
            !safe_document(&fixture(&root, "b.docx", &with_macro), DOCX),
            "{macro_name}"
        );
    }
    let valid = make_zip(&[("[Content_Types].xml", b"<Types/>")]);
    assert!(!safe_document(
        &fixture(&root, "fake.docx", b"PK\x03\x04roto"),
        DOCX
    ));
    let wrong_ext = fixture(&root, "abc.bin", &valid);
    assert!(openable_path(&wrong_ext, DOCX).is_err());
    let wrong_mime = fixture(&root, "abc.docx", &valid);
    assert!(openable_path(&wrong_mime, XLSX).is_err());
    // Un ZIP válido como .docm nunca se abre, aunque el contenido sea limpio.
    let docm = fixture(&root, "abc.docm", &valid);
    assert!(openable_path(&docm, "application/vnd.ms-word.document.macroEnabled.12").is_err());
    for mime in [
        "application/vnd.ms-word.document.macroEnabled.12",
        "application/vnd.ms-excel.sheet.macroEnabled.12",
        "application/vnd.ms-powerpoint.presentation.macroEnabled.12",
        "application/msword",
        "application/vnd.ms-excel",
        "application/vnd.ms-powerpoint",
    ] {
        assert_eq!(open_extension(mime), None, "{mime}");
    }
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn rejects_zip_with_huge_or_broken_central_directory() {
    let root = temp_dir();
    let mut eocd = Vec::new();
    eocd.extend_from_slice(&0x0605_4b50u32.to_le_bytes());
    eocd.extend_from_slice(&[0u8; 4]);
    eocd.extend_from_slice(&1u16.to_le_bytes());
    eocd.extend_from_slice(&1u16.to_le_bytes());
    eocd.extend_from_slice(&(MAX_OOXML_CENTRAL_DIRECTORY as u32 + 1).to_le_bytes());
    eocd.extend_from_slice(&0u32.to_le_bytes());
    eocd.extend_from_slice(&0u16.to_le_bytes());
    let path = fixture(&root, "huge.docx", &eocd);
    assert!(!safe_document(&path, DOCX));
    let mut valid = make_zip(&[("[Content_Types].xml", b"<Types/>")]);
    valid.truncate(valid.len() / 2);
    let path = fixture(&root, "cut.docx", &valid);
    assert!(!safe_document(&path, DOCX));
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn cache_paths_use_message_key_and_verified_type_extension() {
    let root = Path::new("/cache/wa-media");
    assert_eq!(
        original_cache_path(root, "chat", "msg", "application/pdf"),
        root.join("8d09b85393a9b964f8a0c728ec5d49fd52348c72fb30d0052f5dd37e09a4c354.pdf")
    );
    assert_eq!(
        original_cache_path(root, "chat", "msg", DOCX),
        root.join("8d09b85393a9b964f8a0c728ec5d49fd52348c72fb30d0052f5dd37e09a4c354.docx")
    );
    assert_eq!(media_extension("application/octet-stream"), ".bin");
    assert_eq!(media_extension("image/png; x=1"), ".png");
    assert_eq!(
        quicklook_cache_path(root, "chat", "msg"),
        root.join("cf2a5d43b053929cb99dde70f8b35565011039e59e9500021999a2766daa09aa.png")
    );
}

#[test]
fn document_meta_rejects_view_once_and_other_kinds() {
    let page = json!({"messages":[
        {"id":"doc","kind":"document","view_once":false,"media":{"mime":DOCX,"file_name":"informe.docx"}},
    ]});
    let meta = parse_document_meta(&page, "doc").unwrap();
    assert_eq!(meta.mime, DOCX);
    assert_eq!(meta.file_name, "informe.docx");
    let view_once = json!({"messages":[
        {"id":"vo","kind":"document","view_once":true,"media":{"mime":"application/pdf","file_name":"x.pdf"}},
        {"id":"foto","kind":"image","media":{"mime":"image/png","file_name":"x.png"}},
    ]});
    assert!(parse_document_meta(&view_once, "vo").is_none());
    assert!(parse_document_meta(&view_once, "foto").is_none());
    assert!(parse_document_meta(&view_once, "nada").is_none());
}

#[cfg(target_os = "macos")]
#[test]
fn v18_b_quicklook_smoke() {
    let root = temp_dir();
    let input = fixture(
        &root,
        "nota.txt",
        b"Primera linea de una nota inventada.\nSegunda linea.\n",
    );
    let output = root.join("salida.png");
    let ok = crate::platform::macos_quicklook::generate(
        &input,
        &output,
        Some("text/plain"),
        Some("txt"),
        std::time::Duration::from_secs(6),
    );
    let bytes = fs::read(&output).unwrap_or_default();
    eprintln!(
        "quicklook ok={:?} bytes={} png={}",
        ok,
        bytes.len(),
        valid_png_thumbnail(&bytes)
    );
    assert!(ok.is_ok() && valid_png_thumbnail(&bytes));
    fs::remove_dir_all(root).unwrap();
}
