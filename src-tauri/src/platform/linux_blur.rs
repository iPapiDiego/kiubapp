//! Desenfoque del escritorio detrás de la ventana: elige Wayland o X11 según el
//! backend real de GDK y lo repite solo al mostrar la ventana o cambiar su tamaño.

use super::linux_blur_wayland::{Rect, WaylandBlur};
use gtk::glib::translate::ToGlibPtr;
use gtk::prelude::*;
use std::cell::{Cell, RefCell};
use std::ffi::{c_char, c_int, c_long, c_void};

const X11_BLUR: &std::ffi::CStr = c"_KDE_NET_WM_BLUR_BEHIND_REGION";

// Funciones de libgdk-3, ya enlazada por GTK.
extern "C" {
    fn gdk_wayland_display_get_wl_display(display: *mut c_void) -> *mut c_void;
    fn gdk_wayland_window_get_wl_surface(window: *mut c_void) -> *mut c_void;
    fn gdk_atom_intern(name: *const c_char, only_if_exists: c_int) -> *mut c_void;
    fn gdk_screen_get_default() -> *mut c_void;
    fn gdk_screen_get_root_window(screen: *mut c_void) -> *mut c_void;
    fn gdk_property_change(
        window: *mut c_void,
        property: *mut c_void,
        kind: *mut c_void,
        format: c_int,
        mode: c_int,
        data: *const u8,
        elements: c_int,
    );
    fn gdk_property_delete(window: *mut c_void, property: *mut c_void);
    fn gdk_property_get(
        window: *mut c_void,
        property: *mut c_void,
        kind: *mut c_void,
        offset: std::ffi::c_ulong,
        length: std::ffi::c_ulong,
        delete: c_int,
        actual_kind: *mut *mut c_void,
        actual_format: *mut c_int,
        actual_length: *mut c_int,
        data: *mut *mut u8,
    ) -> c_int;
}

enum Blur {
    Wayland(Box<WaylandBlur>),
    /// Última zona pedida (píxeles), para no repetir la propiedad.
    X11(Vec<c_long>),
}

thread_local! {
    static BLUR: RefCell<Option<Blur>> = const { RefCell::new(None) };
    static ENABLED: Cell<bool> = const { Cell::new(true) };
    static RADIUS: Cell<i32> = const { Cell::new(0) };
}

/// Backend real de GDK: `Wayland nativo`, `XWayland` o `X11`.
pub fn backend_name() -> &'static str {
    let wayland_session = std::env::var_os("WAYLAND_DISPLAY").is_some();
    match gtk::gdk::Display::default() {
        Some(display) if display.type_().name() == "GdkWaylandDisplay" => "Wayland nativo",
        Some(_) if wayland_session => "XWayland",
        _ => "X11",
    }
}

/// El gestor X11 anuncia el desenfoque como propiedad de la ventana raíz.
fn x11_offers_blur() -> bool {
    // SAFETY: GDK está iniciado; los punteros de salida son locales y se liberan.
    unsafe {
        let screen = gdk_screen_get_default();
        if screen.is_null() {
            return false;
        }
        let root = gdk_screen_get_root_window(screen);
        let atom = gdk_atom_intern(X11_BLUR.as_ptr(), 0);
        let (mut kind, mut format, mut length, mut data) =
            (std::ptr::null_mut(), 0, 0, std::ptr::null_mut());
        let found = gdk_property_get(
            root,
            atom,
            std::ptr::null_mut(),
            0,
            4,
            0,
            &mut kind,
            &mut format,
            &mut length,
            &mut data,
        ) != 0;
        if !data.is_null() {
            gtk::glib::ffi::g_free(data.cast());
        }
        found
    }
}

fn connect() -> Option<Blur> {
    let display = gtk::gdk::Display::default()?;
    if display.type_().name() == "GdkWaylandDisplay" {
        let raw: *mut gtk::gdk::ffi::GdkDisplay = display.to_glib_none().0;
        // SAFETY: es un display Wayland vivo, que dura lo que el proceso.
        let blur = unsafe { WaylandBlur::connect(gdk_wayland_display_get_wl_display(raw.cast())) };
        return blur.map(|wayland| Blur::Wayland(Box::new(wayland)));
    }
    x11_offers_blur().then(|| Blur::X11(Vec::new()))
}

/// Parte visible de la ventana: excluye las sombras de la decoración propia de GTK.
fn content_rect(window: &gtk::ApplicationWindow) -> Option<Rect> {
    let area = window.child()?.allocation();
    let (mut x, mut y) = (area.x(), area.y());
    let (mut right, mut bottom) = (x + area.width(), y + area.height());
    if let Some(bar) = window.titlebar().filter(|bar| bar.is_visible()) {
        let bar = bar.allocation();
        x = x.min(bar.x());
        y = y.min(bar.y());
        right = right.max(bar.x() + bar.width());
        bottom = bottom.max(bar.y() + bar.height());
    }
    (right - x > 1 && bottom - y > 1).then_some([x, y, right - x, bottom - y])
}

/// Zona con las esquinas redondeadas: un centro y una franja por cada línea curva.
fn rounded(rect: Rect, radius: i32) -> Vec<Rect> {
    let [x, y, width, height] = rect;
    if radius <= 0 || width <= radius * 2 || height <= radius * 2 {
        return vec![rect];
    }
    let mut rects = vec![[x, y + radius, width, height - radius * 2]];
    for line in 0..radius {
        let dy = f64::from(radius - line) - 0.5;
        let r = f64::from(radius);
        let inset = (r - (r * r - dy * dy).sqrt()).ceil() as i32;
        rects.push([x + inset, y + line, width - inset * 2, 1]);
        rects.push([x + inset, y + height - 1 - line, width - inset * 2, 1]);
    }
    rects
}

fn update(window: &gtk::ApplicationWindow) {
    if !ENABLED.get() || !window.is_mapped() {
        return;
    }
    let (Some(native), Some(rect)) = (window.window(), content_rect(window)) else {
        return;
    };
    let raw: *mut gtk::gdk::ffi::GdkWindow = native.to_glib_none().0;
    let rects = rounded(rect, RADIUS.get());
    let changed = BLUR.with_borrow_mut(|blur| match blur {
        // SAFETY: la ventana está mapeada, así que GDK devuelve su superficie viva o nulo.
        Some(Blur::Wayland(wayland)) => unsafe {
            let surface = gdk_wayland_window_get_wl_surface(raw.cast());
            !surface.is_null() && wayland.apply(surface, &rects)
        },
        Some(Blur::X11(last)) => {
            let scale = window.scale_factor();
            let region: Vec<c_long> = rects
                .iter()
                .flat_map(|rect| rect.map(|value| c_long::from(value * scale)))
                .collect();
            if *last == region {
                return false;
            }
            // SAFETY: propiedad CARDINAL de 32 bits: GDK espera un array de `long`.
            unsafe {
                gdk_property_change(
                    raw.cast(),
                    gdk_atom_intern(X11_BLUR.as_ptr(), 0),
                    gdk_atom_intern(c"CARDINAL".as_ptr(), 0),
                    32,
                    0,
                    region.as_ptr().cast(),
                    region.len() as c_int,
                );
            }
            *last = region;
            true
        }
        None => false,
    });
    // El estado de Wayland se aplica con el siguiente fotograma de GTK.
    if changed {
        // Basta un píxel para que GTK entregue un fotograma: no se repinta la ventana entera.
        window.queue_draw_area(rect[0], rect[1], 1, 1);
    }
}

/// Prepara el desenfoque en el hilo principal. Devuelve si el escritorio lo ofrece.
pub fn setup(window: &gtk::ApplicationWindow) -> bool {
    let blur = connect();
    let available = blur.is_some();
    BLUR.set(blur);
    if !available {
        return false;
    }
    window.connect_map(update);
    window.connect_size_allocate(|window, _| update(window));
    // GTK destruye el wl_surface al ocultar: se suelta el efecto y se rehace al mostrar.
    window.connect_unmap(|_| {
        BLUR.with_borrow_mut(|blur| {
            if let Some(Blur::Wayland(wayland)) = blur {
                wayland.clear();
            }
        });
    });
    update(window);
    available
}

/// Radio de las esquinas de la interfaz (`linux.css`).
const CORNER: i32 = 12;

/// Redondea la zona desenfocada igual que la ventana.
pub fn set_rounded(window: &gtk::ApplicationWindow, on: bool) {
    let radius = if on { CORNER } else { 0 };
    if RADIUS.replace(radius) != radius {
        update(window);
    }
}

/// Enciende o apaga el desenfoque en caliente (ajuste de ventana transparente).
pub fn set_enabled(window: &gtk::ApplicationWindow, enabled: bool) {
    ENABLED.set(enabled);
    if enabled {
        update(window);
        return;
    }
    let native = window.window();
    BLUR.with_borrow_mut(|blur| match blur {
        Some(Blur::Wayland(wayland)) => wayland.disable(),
        Some(Blur::X11(last)) => {
            last.clear();
            if let Some(native) = &native {
                let raw: *mut gtk::gdk::ffi::GdkWindow = native.to_glib_none().0;
                // SAFETY: ventana GDK viva.
                unsafe {
                    gdk_property_delete(raw.cast(), gdk_atom_intern(X11_BLUR.as_ptr(), 0));
                }
            }
        }
        None => {}
    });
    window.queue_draw_area(0, 0, 1, 1);
}
