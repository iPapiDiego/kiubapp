//! Funciones de WebKitGTK que se apagan con su ajuste oficial de ejecución
//! (`webkit_settings_set_feature_enabled`, WebKitGTK ≥ 2.42): la propagación de daños y,
//! con «Fluidez alta», el límite de la página a 60.

use gtk::glib::translate::ToGlibPtr;
use std::ffi::{c_char, c_int, c_void, CStr};
use webkit2gtk::{WebView, WebViewExt};

const DAMAGE: &CStr = c"PropagateDamagingInformation";
const NEAR_60: &CStr = c"PreferPageRenderingUpdatesNear60FPS";

// Funciones de libwebkit2gtk-4.1, ya enlazada por wry.
extern "C" {
    fn webkit_settings_get_all_features() -> *mut c_void;
    fn webkit_feature_list_get_length(list: *mut c_void) -> usize;
    fn webkit_feature_list_get(list: *mut c_void, index: usize) -> *mut c_void;
    fn webkit_feature_list_unref(list: *mut c_void);
    fn webkit_feature_get_identifier(feature: *mut c_void) -> *const c_char;
    fn webkit_settings_set_feature_enabled(
        settings: *mut c_void,
        feature: *mut c_void,
        enabled: c_int,
    );
}

fn set_off(view: &WebView, wanted: &CStr) -> bool {
    let Some(settings) = view.settings() else {
        return false;
    };
    let raw: *mut webkit2gtk::ffi::WebKitSettings = settings.to_glib_none().0;
    let mut found = false;
    // SAFETY: la lista vive hasta `unref`; cada índice es menor que su longitud y el
    // identificador es una cadena C válida mientras exista la lista.
    unsafe {
        let list = webkit_settings_get_all_features();
        if list.is_null() {
            return false;
        }
        for index in 0..webkit_feature_list_get_length(list) {
            let feature = webkit_feature_list_get(list, index);
            if CStr::from_ptr(webkit_feature_get_identifier(feature)) == wanted {
                webkit_settings_set_feature_enabled(raw.cast(), feature, 0);
                found = true;
                break;
            }
        }
        webkit_feature_list_unref(list);
    }
    found
}

/// WebKit solo lee estos ajustes al crear el proceso de la página: se crea uno nuevo y se
/// vuelve a cargar. Se llama nada más crear la vista.
pub fn restart_without(view: &WebView, damage: bool, near_60: bool) {
    let mut changed = damage && set_off(view, DAMAGE);
    if near_60 {
        changed |= set_off(view, NEAR_60);
    }
    if !changed {
        return;
    }
    if let Some(uri) = view.uri() {
        view.terminate_web_process();
        view.load_uri(&uri);
    }
}
