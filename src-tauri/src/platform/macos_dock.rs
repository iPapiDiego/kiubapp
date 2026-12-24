//! Icono del Dock mientras la app está abierta. No modifica el paquete ni su firma.

use objc2::{AnyThread, MainThreadMarker};
use objc2_app_kit::{NSApplication, NSImage};
use objc2_foundation::NSString;
use std::path::Path;

/// `None` devuelve el icono del paquete. Fuera del hilo principal no hace nada.
pub(crate) fn set_dock_icon(icon: Option<&Path>) {
    let Some(mtm) = MainThreadMarker::new() else {
        return;
    };
    let image = icon.and_then(|path| {
        NSImage::initWithContentsOfFile(NSImage::alloc(), &NSString::from_str(path.to_str()?))
    });
    // SAFETY: AppKit en el hilo principal; la imagen vive durante la llamada.
    unsafe { NSApplication::sharedApplication(mtm).setApplicationIconImage(image.as_deref()) };
}
