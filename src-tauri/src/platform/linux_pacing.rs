//! Con «Fluidez alta»: GTK 3 no pide `wl_surface.frame` si presenta con OpenGL y cae a 60 Hz.
//! Mover una ventana emergente de 1×1 (API pública) deja un commit pendiente y lo pide. Solo
//! mientras hay desplazamiento (la rueda suave acaba dentro de ese margen); en reposo, nada.

use gtk::prelude::*;
use std::cell::Cell;
use std::rc::Rc;
use std::time::{Duration, Instant};
use webkit2gtk::WebView;

/// Margen tras el último evento de desplazamiento.
const HOLD: Duration = Duration::from_millis(400);
/// Espera a que la ventana esté en pantalla.
const SETTLE: Duration = Duration::from_secs(2);

pub fn watch(view: &WebView) {
    let until = Rc::new(Cell::new(Instant::now()));
    let scrolled = until.clone();
    view.connect_scroll_event(move |_, _| {
        scrolled.set(Instant::now() + HOLD);
        gtk::glib::Propagation::Proceed
    });
    let view = view.clone();
    gtk::glib::timeout_add_local_once(SETTLE, move || install(&view, until));
}

fn install(view: &WebView, until: Rc<Cell<Instant>>) {
    let Some(parent) = view
        .toplevel()
        .and_then(|top| top.downcast::<gtk::Window>().ok())
    else {
        return;
    };
    let popup = gtk::Window::new(gtk::WindowType::Popup);
    popup.set_transient_for(Some(&parent));
    popup.set_attached_to(Some(&parent));
    popup.set_visual(
        WidgetExt::screen(&parent)
            .and_then(|s| s.rgba_visual())
            .as_ref(),
    );
    popup.set_app_paintable(true);
    popup.set_accept_focus(false);
    popup.resize(1, 1);
    popup.move_(0, 0);
    popup.realize();
    popup.input_shape_combine_region(Some(&gtk::cairo::Region::create()));
    popup.show();
    // Al ocultar la ventana (bandeja) la subsuperficie se pierde: se rehace al volver.
    let hidden = popup.clone();
    parent.connect_unmap(move |_| hidden.hide());
    let shown = popup.clone();
    parent.connect_map(move |_| shown.show());
    let Some(clock) = parent.window().and_then(|w| w.frame_clock()) else {
        return;
    };
    let step = Cell::new(0);
    clock.connect_local("paint", true, move |_| {
        if Instant::now() < until.get() {
            if let Some(window) = popup.window().filter(|w| w.is_visible()) {
                step.set(1 - step.get());
                window.move_(step.get(), 0);
            }
        }
        None
    });
}
