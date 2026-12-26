//! Lectura nativa del portapapeles (macOS / Linux) tras el gesto de pegar.
//!
//! Primero se miran archivos locales; después texto y por último imágenes.
//! La lectura se hace en el hilo principal del SO y la espera fuera del de la IPC.
//! En Linux las peticiones GTK son asíncronas con plazo total de 5 s.
#[cfg(target_os = "macos")]
use super::MAX_TIFF_BYTES;
#[cfg(target_os = "linux")]
use super::{
    clipboard_plan, selection_length, timeout_read, ClipboardRequest, SelectionLength,
    CLIPBOARD_TIMEOUT,
};
use super::{ClipboardFiles, ClipboardRead, MAX_PASTE_BYTES};
#[cfg(not(target_os = "linux"))]
use std::time::Duration;
#[cfg(target_os = "linux")]
use std::{cell::RefCell, rc::Rc};
use std::{path::PathBuf, sync::mpsc};
use tauri::AppHandle;

/// Lee el portapapeles en el hilo principal sin bloquear la IPC.
pub(super) async fn read_clipboard(app: &AppHandle) -> ClipboardRead {
    let (sender, receiver) = mpsc::channel();
    if app
        .run_on_main_thread(move || {
            #[cfg(target_os = "linux")]
            start_linux_read(sender);
            #[cfg(not(target_os = "linux"))]
            let _ = sender.send(read_clipboard_main());
        })
        .is_err()
    {
        return ClipboardRead::None;
    }
    #[cfg(target_os = "linux")]
    let wait = CLIPBOARD_TIMEOUT;
    #[cfg(not(target_os = "linux"))]
    let wait = Duration::from_secs(5);
    tauri::async_runtime::spawn_blocking(move || receiver.recv_timeout(wait))
        .await
        .ok()
        .and_then(|result| result.ok())
        .unwrap_or_else(timed_out_or_none)
}

fn timed_out_or_none() -> ClipboardRead {
    #[cfg(target_os = "linux")]
    {
        timeout_read()
    }
    #[cfg(not(target_os = "linux"))]
    {
        ClipboardRead::None
    }
}

#[cfg(target_os = "macos")]
fn read_clipboard_main() -> ClipboardRead {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{
        NSPasteboard, NSPasteboardType, NSPasteboardTypePNG, NSPasteboardTypeString,
        NSPasteboardTypeTIFF,
    };
    use objc2_foundation::NSString;

    if MainThreadMarker::new().is_none() {
        return ClipboardRead::None;
    }
    let board = NSPasteboard::generalPasteboard();
    if let Some(files) = read_file_urls(&board) {
        return files;
    }
    if let Some(text) = board.stringForType(unsafe { NSPasteboardTypeString }) {
        let text = text.to_string();
        if !text.trim().is_empty() {
            return ClipboardRead::Text(text);
        }
    }
    let jpeg = NSString::from_str("public.jpeg");
    let jpeg_image = NSString::from_str("image/jpeg");
    let webp = NSString::from_str("org.webmproject.webp");
    let webp_image = NSString::from_str("image/webp");
    let types: [&NSPasteboardType; 5] = [
        unsafe { NSPasteboardTypePNG },
        &jpeg,
        &jpeg_image,
        &webp,
        &webp_image,
    ];
    for data_type in types {
        if let Some(result) = read_pasteboard_type(&board, data_type, MAX_PASTE_BYTES) {
            return result;
        }
    }
    if let Some(result) =
        read_pasteboard_type(&board, unsafe { NSPasteboardTypeTIFF }, MAX_TIFF_BYTES)
    {
        return result;
    }
    ClipboardRead::None
}

#[cfg(target_os = "macos")]
fn read_file_urls(board: &objc2_app_kit::NSPasteboard) -> Option<ClipboardRead> {
    use objc2::ClassType;
    use objc2_app_kit::NSPasteboardTypeFileURL;
    use objc2_foundation::{NSArray, NSURL};

    let file_type = unsafe { NSPasteboardTypeFileURL };
    board.availableTypeFromArray(&NSArray::from_slice(&[file_type]))?;
    let url_classes = NSArray::from_slice(&[NSURL::class()]);
    let objects = unsafe { board.readObjectsForClasses_options(&url_classes, None) };
    let mut paths = Vec::new();
    let mut invalid = 0usize;
    if let Some(objects) = objects {
        for index in 0..objects.count() {
            let object = objects.objectAtIndex(index);
            let Some(url) = object.downcast_ref::<NSURL>() else {
                invalid += 1;
                continue;
            };
            if !url.isFileURL() {
                invalid += 1;
                continue;
            }
            match url.filePathURL().and_then(|url| url.path()) {
                Some(path) => paths.push(PathBuf::from(path.to_string())),
                None => invalid += 1,
            }
        }
    }
    if paths.is_empty() && invalid == 0 {
        invalid = 1;
    }
    Some(ClipboardRead::Files(ClipboardFiles { paths, invalid }))
}

#[cfg(target_os = "macos")]
fn read_pasteboard_type(
    board: &objc2_app_kit::NSPasteboard,
    data_type: &objc2_foundation::NSString,
    limit: u64,
) -> Option<ClipboardRead> {
    let data = board.dataForType(data_type)?;
    if data.length() as u64 > limit {
        return Some(ClipboardRead::TooLarge);
    }
    let bytes = nsdata_bytes(&data)?;
    (!bytes.is_empty()).then_some(ClipboardRead::Bytes(bytes))
}

#[cfg(target_os = "macos")]
fn nsdata_bytes(data: &objc2_foundation::NSData) -> Option<Vec<u8>> {
    use std::ptr::NonNull;

    let length = data.length();
    let mut bytes = vec![0u8; length];
    if length > 0 {
        let pointer = NonNull::new(bytes.as_mut_ptr().cast())?;
        unsafe { data.getBytes_length(pointer, length) };
    }
    Some(bytes)
}

#[cfg(target_os = "linux")]
struct LinuxRead {
    sender: Option<mpsc::Sender<ClipboardRead>>,
    timeout: Option<gtk::glib::SourceId>,
    plan: Vec<ClipboardRequest>,
    next: usize,
}

#[cfg(target_os = "linux")]
fn start_linux_read(sender: mpsc::Sender<ClipboardRead>) {
    use gtk::{gdk, glib};

    let state = Rc::new(RefCell::new(LinuxRead {
        sender: Some(sender),
        timeout: None,
        plan: Vec::new(),
        next: 0,
    }));
    let timeout_state = Rc::clone(&state);
    let timeout = glib::timeout_add_local_once(CLIPBOARD_TIMEOUT, move || {
        let sender = {
            let mut pending = timeout_state.borrow_mut();
            pending.timeout = None;
            pending.sender.take()
        };
        if let Some(sender) = sender {
            let _ = sender.send(timeout_read());
        }
    });
    state.borrow_mut().timeout = Some(timeout);
    let clipboard = gtk::Clipboard::get(&gdk::SELECTION_CLIPBOARD);
    let targets = gdk::Atom::intern("TARGETS");
    let targets_state = Rc::clone(&state);
    clipboard.request_contents(&targets, move |clipboard, selection| {
        if targets_state.borrow().sender.is_none() {
            return;
        }
        let names: Vec<String> = selection
            .targets()
            .map(|atoms| {
                atoms
                    .into_iter()
                    .map(|atom| atom.name().to_string())
                    .collect()
            })
            .unwrap_or_default();
        {
            let mut pending = targets_state.borrow_mut();
            if pending.sender.is_none() {
                return;
            }
            pending.plan = clipboard_plan(&names);
            pending.next = 0;
        }
        request_next(clipboard, &targets_state);
    });
}

#[cfg(target_os = "linux")]
fn active_state(state: &Rc<RefCell<LinuxRead>>) -> bool {
    state.borrow().sender.is_some()
}

#[cfg(target_os = "linux")]
fn finish_read(state: &Rc<RefCell<LinuxRead>>, result: ClipboardRead) {
    if !active_state(state) {
        return;
    }
    let (sender, timeout) = {
        let mut pending = state.borrow_mut();
        (pending.sender.take(), pending.timeout.take())
    };
    if let Some(timeout) = timeout {
        timeout.remove();
    }
    if let Some(sender) = sender {
        let _ = sender.send(result);
    }
}

#[cfg(target_os = "linux")]
fn request_next(clipboard: &gtk::Clipboard, state: &Rc<RefCell<LinuxRead>>) {
    use gtk::gdk;

    let request = {
        let pending = state.borrow();
        if pending.sender.is_none() {
            return;
        }
        pending.plan.get(pending.next).copied()
    };
    let Some(request) = request else {
        finish_read(state, ClipboardRead::None);
        return;
    };
    state.borrow_mut().next += 1;
    match request {
        ClipboardRequest::Text => {
            let callback_state = Rc::clone(state);
            clipboard.request_text(move |clipboard, text| {
                if !active_state(&callback_state) {
                    return;
                }
                if let Some(text) = text {
                    let text = text.to_string();
                    if !text.trim().is_empty() {
                        finish_read(&callback_state, ClipboardRead::Text(text));
                        return;
                    }
                }
                request_next(clipboard, &callback_state);
            });
        }
        ClipboardRequest::Image(mime) => {
            let target = gdk::Atom::intern(mime);
            let callback_state = Rc::clone(state);
            clipboard.request_contents(&target, move |clipboard, selection| {
                if !active_state(&callback_state) {
                    return;
                }
                match selection_length(selection.length(), MAX_PASTE_BYTES) {
                    SelectionLength::Empty => request_next(clipboard, &callback_state),
                    SelectionLength::TooLarge => {
                        finish_read(&callback_state, ClipboardRead::TooLarge);
                    }
                    SelectionLength::Bytes(_) => {
                        let bytes = selection.data();
                        if bytes.is_empty() {
                            request_next(clipboard, &callback_state);
                        } else if bytes.len() as u64 > MAX_PASTE_BYTES {
                            finish_read(&callback_state, ClipboardRead::TooLarge);
                        } else {
                            finish_read(&callback_state, ClipboardRead::Bytes(bytes));
                        }
                    }
                }
            });
        }
        ClipboardRequest::GnomeFiles | ClipboardRequest::UriList => {
            let gnome = matches!(request, ClipboardRequest::GnomeFiles);
            let name = if gnome {
                "x-special/gnome-copied-files"
            } else {
                "text/uri-list"
            };
            let target = gdk::Atom::intern(name);
            let callback_state = Rc::clone(state);
            clipboard.request_contents(&target, move |clipboard, selection| {
                if !active_state(&callback_state) {
                    return;
                }
                match selection_length(selection.length(), MAX_PASTE_BYTES) {
                    SelectionLength::Empty => request_next(clipboard, &callback_state),
                    SelectionLength::TooLarge => {
                        finish_read(&callback_state, ClipboardRead::TooLarge);
                    }
                    SelectionLength::Bytes(_) => {
                        let text = String::from_utf8_lossy(&selection.data()).into_owned();
                        if text.trim().is_empty() {
                            request_next(clipboard, &callback_state);
                        } else if gnome {
                            finish_read(
                                &callback_state,
                                ClipboardRead::Files(parse_gnome_copied_files(&text)),
                            );
                        } else {
                            let files = parse_uri_list(&text);
                            if files.paths.is_empty() && files.invalid == 0 {
                                request_next(clipboard, &callback_state);
                            } else {
                                finish_read(&callback_state, ClipboardRead::Files(files));
                            }
                        }
                    }
                }
            });
        }
    }
}

#[cfg(not(any(target_os = "macos", target_os = "linux")))]
fn read_clipboard_main() -> ClipboardRead {
    ClipboardRead::None
}

/// Decodifica una URI `file://` local (con `%20`, tildes, etc.) a una ruta.
#[cfg(any(target_os = "linux", test))]
pub(super) fn decode_file_uri(uri: &str) -> Option<PathBuf> {
    let trimmed = uri.trim();
    let rest = trimmed
        .get(..7)
        .filter(|prefix| prefix.eq_ignore_ascii_case("file://"))
        .and_then(|_| trimmed.get(7..))?;
    let raw = if rest.starts_with('/') {
        rest.to_string()
    } else {
        format!("/{}", rest.strip_prefix("localhost/")?)
    };
    if raw.contains('\0') {
        return None;
    }
    let decoded = percent_decode(&raw)?;
    if decoded.is_empty() || !decoded.starts_with('/') || decoded.contains('\0') {
        return None;
    }
    Some(PathBuf::from(decoded))
}

#[cfg(any(target_os = "linux", test))]
fn percent_decode(input: &str) -> Option<String> {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' {
            let high = hex_digit(*bytes.get(index + 1)?)?;
            let low = hex_digit(*bytes.get(index + 2)?)?;
            out.push((high << 4) | low);
            index += 3;
        } else {
            out.push(bytes[index]);
            index += 1;
        }
    }
    String::from_utf8(out).ok()
}

#[cfg(any(target_os = "linux", test))]
fn hex_digit(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

/// `text/uri-list`: solo líneas `file://` locales; los enlaces remotos se ignoran.
#[cfg(any(target_os = "linux", test))]
pub(super) fn parse_uri_list(text: &str) -> ClipboardFiles {
    let mut files = ClipboardFiles {
        paths: Vec::new(),
        invalid: 0,
    };
    for raw in text.lines() {
        let line = raw.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        if !line
            .get(..7)
            .is_some_and(|prefix| prefix.eq_ignore_ascii_case("file://"))
        {
            continue;
        }
        match decode_file_uri(line) {
            Some(path) => files.paths.push(path),
            None => files.invalid += 1,
        }
    }
    files
}

/// `x-special/gnome-copied-files`: primera línea `copy`/`cut` y luego URIs.
#[cfg(any(target_os = "linux", test))]
pub(super) fn parse_gnome_copied_files(text: &str) -> ClipboardFiles {
    let mut files = ClipboardFiles {
        paths: Vec::new(),
        invalid: 0,
    };
    for raw in text.lines() {
        let line = raw.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let action = line.to_ascii_lowercase();
        if action == "copy" || action == "cut" {
            continue;
        }
        match decode_file_uri(line) {
            Some(path) => files.paths.push(path),
            None => files.invalid += 1,
        }
    }
    files
}
