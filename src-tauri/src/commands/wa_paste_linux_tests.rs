use super::super::load_items;
use super::*;
use std::time::Duration;

fn target_names(values: &[&str]) -> Vec<String> {
    values.iter().map(|value| (*value).to_string()).collect()
}

#[test]
fn clipboard_plan_requests_only_advertised_types_in_priority_order() {
    let plan = clipboard_plan(&target_names(&[
        "image/webp",
        "text/plain;charset=utf-8",
        "text/uri-list",
        "image/png",
        "x-special/gnome-copied-files",
        "image/jpeg",
    ]));
    assert_eq!(
        plan,
        vec![
            ClipboardRequest::GnomeFiles,
            ClipboardRequest::UriList,
            ClipboardRequest::Text,
            ClipboardRequest::Image("image/png"),
            ClipboardRequest::Image("image/jpeg"),
            ClipboardRequest::Image("image/webp"),
        ]
    );
    assert_eq!(
        clipboard_plan(&target_names(&["UTF8_STRING", "image/jpeg"])),
        vec![
            ClipboardRequest::Text,
            ClipboardRequest::Image("image/jpeg")
        ]
    );
    assert_eq!(
        clipboard_plan(&target_names(&["text/plain", "image/webp"])),
        vec![
            ClipboardRequest::Text,
            ClipboardRequest::Image("image/webp")
        ]
    );
    assert!(clipboard_plan(&target_names(&["TARGETS", "application/octet-stream"])).is_empty());
}

#[test]
fn clipboard_rejects_oversized_selection_before_copying_bytes() {
    assert_eq!(
        selection_length(-1, MAX_PASTE_BYTES),
        SelectionLength::Empty
    );
    assert_eq!(selection_length(0, MAX_PASTE_BYTES), SelectionLength::Empty);
    assert_eq!(
        selection_length(MAX_PASTE_BYTES as i32, MAX_PASTE_BYTES),
        SelectionLength::Bytes(MAX_PASTE_BYTES as usize)
    );
    assert_eq!(
        selection_length(MAX_PASTE_BYTES as i32 + 1, MAX_PASTE_BYTES),
        SelectionLength::TooLarge
    );
    assert_eq!(
        selection_length(i32::MAX, MAX_PASTE_BYTES),
        SelectionLength::TooLarge
    );
}

#[test]
fn linux_timeout_shows_paste_error_instead_of_silence() {
    assert_eq!(CLIPBOARD_TIMEOUT, Duration::from_secs(5));
    let ClipboardRead::Files(files) = timeout_read() else {
        panic!("el plazo vencido debe producir un resultado visible");
    };
    assert_eq!(files.invalid, 0);
    let loaded = load_items(&files.paths, Some("image"), 20, None);
    assert!(loaded.items.is_empty());
    assert!(loaded.rejected.is_empty());
    assert!(loaded.selected > 0);
}

#[test]
fn linux_reading_is_async_and_never_waits_on_gtk() {
    let source = include_str!("wa_paste_clipboard.rs");
    for blocking in [
        "wait_for_text(",
        "wait_for_contents(",
        "wait_for_targets(",
        "wait_for_image(",
    ] {
        assert!(!source.contains(blocking), "llamada bloqueante: {blocking}");
    }
    for required in [
        "request_contents(",
        "request_text(",
        "timeout_add_local_once(",
    ] {
        assert!(source.contains(required), "falta {required}");
    }
    let mut after_data = 0usize;
    let mut data_calls = 0usize;
    for (index, _) in source.match_indices("selection.data()") {
        let before = &source[after_data..index];
        assert!(
            before.contains("selection.length()"),
            "selection.data() sin comprobar selection.length() antes"
        );
        after_data = index + "selection.data()".len();
        data_calls += 1;
    }
    assert!(data_calls >= 2, "se esperaban lecturas de datos con límite");
}
