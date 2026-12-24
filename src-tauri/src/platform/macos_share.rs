//! Portapapeles de imágenes y menú «Compartir» del sistema en macOS.
//! Ambas funciones deben ejecutarse en el hilo principal.

use objc2::{
    rc::Retained,
    runtime::{AnyObject, ProtocolObject},
    AnyThread, MainThreadMarker,
};
use objc2_app_kit::{NSImage, NSPasteboard, NSPasteboardWriting, NSSharingServicePicker, NSView};
use objc2_foundation::{NSArray, NSPoint, NSRect, NSRectEdge, NSSize, NSString, NSURL};
use std::{cell::RefCell, path::Path};

thread_local! {
    // El selector debe seguir vivo mientras está abierto.
    static PICKER: RefCell<Option<Retained<NSSharingServicePicker>>> =
        const { RefCell::new(None) };
}

/// Sustituye el portapapeles por la imagen del archivo indicado.
pub(crate) fn copy_image(path: &Path) -> bool {
    let Some(path) = path.to_str() else {
        return false;
    };
    let Some(image) = NSImage::initWithContentsOfFile(NSImage::alloc(), &NSString::from_str(path))
    else {
        return false;
    };
    let board = NSPasteboard::generalPasteboard();
    board.clearContents();
    let item: &ProtocolObject<dyn NSPasteboardWriting> = ProtocolObject::from_ref(&*image);
    board.writeObjects(&NSArray::from_slice(&[item]))
}

/// Abre el selector de compartir junto al rectángulo (en puntos de la vista).
pub(crate) fn share_file(
    webview: tauri::webview::PlatformWebview,
    path: &Path,
    [x, y, width, height]: [f64; 4],
) -> bool {
    let Some(path) = path.to_str() else {
        return false;
    };
    if MainThreadMarker::new().is_none() {
        return false;
    }
    // Tauri entrega un WKWebView válido durante el cierre de with_webview, y
    // WKWebView es una NSView.
    let Some(view) = (unsafe { (webview.inner() as *const NSView).as_ref() }) else {
        return false;
    };
    let url = NSURL::fileURLWithPath(&NSString::from_str(path));
    let item: &AnyObject = &url;
    let items = NSArray::from_slice(&[item]);
    // Los elementos son NSURL, que AppKit admite para compartir.
    let picker =
        unsafe { NSSharingServicePicker::initWithItems(NSSharingServicePicker::alloc(), &items) };
    let bounds = view.bounds();
    let height = height.max(1.0);
    let top = if view.isFlipped() {
        y
    } else {
        bounds.size.height - y - height
    };
    let rect = NSRect::new(
        NSPoint::new(
            x.clamp(0.0, bounds.size.width),
            top.clamp(0.0, bounds.size.height),
        ),
        NSSize::new(width.max(1.0), height),
    );
    picker.showRelativeToRect_ofView_preferredEdge(rect, view, NSRectEdge::MaxY);
    PICKER.with(|slot| *slot.borrow_mut() = Some(picker));
    true
}
