//! Copia de imágenes al portapapeles de GTK. Debe ejecutarse en el hilo principal.

use gtk::{gdk, gdk_pixbuf::Pixbuf, Clipboard};
use std::path::Path;

/// Sustituye el portapapeles por la imagen del archivo indicado.
pub(crate) fn copy_image(path: &Path) -> bool {
    let Ok(image) = Pixbuf::from_file(path) else {
        return false;
    };
    let clipboard = Clipboard::get(&gdk::SELECTION_CLIPBOARD);
    clipboard.set_image(&image);
    clipboard.store();
    true
}
