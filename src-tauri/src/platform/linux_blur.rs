//! Desenfoque del escritorio detrás de la ventana en Wayland: solo Wayland,
//! `ext-background-effect-v1` o el protocolo de KWin; se repite al mostrar la ventana
//! o cambiar su tamaño.

use super::linux_blur_wayland::{Rect, WaylandBlur};
use gtk::glib::translate::ToGlibPtr;
use gtk::prelude::*;
use std::cell::{Cell, RefCell};
use std::ffi::c_void;

// Funciones de libgdk-3, ya enlazada por GTK.
extern "C" {
    fn gdk_wayland_display_get_wl_display(display: *mut c_void) -> *mut c_void;
    fn gdk_wayland_window_get_wl_surface(window: *mut c_void) -> *mut c_void;
}

thread_local! {
    static BLUR: RefCell<Option<Box<WaylandBlur>>> = const { RefCell::new(None) };
    static ENABLED: Cell<bool> = const { Cell::new(true) };
    static RADIUS: Cell<i32> = const { Cell::new(0) };
}

fn connect() -> Option<Box<WaylandBlur>> {
    let display = gtk::gdk::Display::default()?;
    if display.type_().name() != "GdkWaylandDisplay" {
        return None;
    }
    let raw: *mut gtk::gdk::ffi::GdkDisplay = display.to_glib_none().0;
    // SAFETY: es un display Wayland vivo, que dura lo que el proceso.
    let blur = unsafe { WaylandBlur::connect(gdk_wayland_display_get_wl_display(raw.cast())) };
    blur.map(Box::new)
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
    let changed = BLUR.with_borrow_mut(|blur| {
        let Some(wayland) = blur.as_deref_mut() else {
            return false;
        };
        // SAFETY: la ventana está mapeada, así que GDK devuelve su superficie viva o nulo.
        unsafe {
            let surface = gdk_wayland_window_get_wl_surface(raw.cast());
            !surface.is_null() && wayland.apply(surface, &rects)
        }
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
            if let Some(wayland) = blur.as_deref_mut() {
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
    BLUR.with_borrow_mut(|blur| {
        if let Some(wayland) = blur.as_deref_mut() {
            wayland.disable();
        }
    });
    window.queue_draw_area(0, 0, 1, 1);
}
