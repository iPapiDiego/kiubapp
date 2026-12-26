use super::*;
use serde_json::json;
use std::{fs, path::PathBuf};

fn temp_dir() -> PathBuf {
    let path = std::env::temp_dir()
        .canonicalize()
        .unwrap()
        .join(format!("wa-attachment-{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&path).unwrap();
    path
}

#[test]
fn reports_unsupported_and_too_large_problems() {
    let root = temp_dir();
    let script = root.join("script.sh");
    fs::write(&script, b"#!/bin/sh").unwrap();
    assert_eq!(
        validate_attachment(&script, "document"),
        Err(AttachmentProblem::UnsupportedFormat)
    );
    let big_image = root.join("big.png");
    let file = fs::File::create(&big_image).unwrap();
    file.set_len(IMAGE_VIDEO_LIMIT_BYTES + 1).unwrap();
    assert_eq!(
        validate_attachment(&big_image, "image"),
        Err(AttachmentProblem::TooLarge(64))
    );
    let big_doc = root.join("big.pdf");
    let file = fs::File::create(&big_doc).unwrap();
    file.set_len(DOCUMENT_LIMIT_BYTES + 1).unwrap();
    assert_eq!(
        validate_attachment(&big_doc, "document"),
        Err(AttachmentProblem::TooLarge(100))
    );
    assert_eq!(
        classify_attachment(&big_doc),
        Err(AttachmentProblem::TooLarge(100))
    );
    assert_eq!(
        classify_attachment(&script),
        Err(AttachmentProblem::UnsupportedFormat)
    );
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn typed_errors_and_rejections_use_stable_codes() {
    for (problem, code) in [
        (
            AttachmentProblem::UnsupportedFormat,
            "media_unsupported_format",
        ),
        (AttachmentProblem::TooLarge(100), "media_too_large"),
    ] {
        assert_eq!(serde_json::to_value(problem.error()).unwrap(), json!(code));
        let rejected = problem.rejected().unwrap();
        assert_eq!(rejected.code, code);
        assert!(serde_json::to_value(rejected)
            .unwrap()
            .get("code")
            .is_some());
    }
    let rejected = AttachmentProblem::TooLarge(64).rejected().unwrap();
    assert_eq!(
        serde_json::to_value(rejected).unwrap(),
        json!({"code": "media_too_large", "limitMb": 64})
    );
    assert!(AttachmentProblem::Invalid.rejected().is_none());
    assert_eq!(
        serde_json::to_value(AttachmentProblem::Invalid.error()).unwrap(),
        json!("Entrada inválida: Archivo o parámetros no permitidos")
    );
}

#[test]
fn doc_lists_match_sidecar_allowlist() {
    for (kind, exts) in [
        ("image", &["jpg", "jpeg", "png", "webp"][..]),
        ("video", &["mp4", "mov"][..]),
        ("audio", &["ogg", "opus", "mp3", "wav", "m4a"][..]),
        (
            "document",
            &[
                "pdf", "txt", "csv", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "rtf", "odt",
                "ods", "odp", "zip", "md", "json",
            ][..],
        ),
    ] {
        let combo = kind_extensions(kind).unwrap();
        assert_eq!(combo.len(), exts.len(), "{kind}");
        for ext in exts {
            assert!(combo.contains(ext), "{kind} missing {ext}");
        }
    }
}
