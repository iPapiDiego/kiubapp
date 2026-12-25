//! Dice a la interfaz si el desplazamiento viene de una muesca de ratón: JavaScript no puede
//! distinguirlo de un touchpad y solo las muescas se animan (`scripts/smooth-wheel.ts`).

use crate::services::graphics::is_wheel_notch;
use gtk::gdk::{InputSource, ScrollDirection};
use gtk::prelude::*;
use std::cell::Cell;
use std::time::{Duration, Instant};
use webkit2gtk::{WebView, WebViewExt};

/// Se repite cada poco por si la página se recargó.
const RESEND: Duration = Duration::from_secs(1);

pub fn watch(view: &WebView) {
    let sent: Cell<Option<(bool, Instant)>> = Cell::new(None);
    // Corre antes que el manejador de WebKit, así que el aviso sale antes que el evento.
    view.connect_scroll_event(move |view, event| {
        let mouse = event
            .source_device()
            .is_some_and(|device| device.source() == InputSource::Mouse);
        let notch = match event.direction() {
            ScrollDirection::Smooth => {
                let (x, y) = event.delta();
                is_wheel_notch(mouse, x, y)
            }
            ScrollDirection::Up | ScrollDirection::Down => mouse,
            _ => false,
        };
        let now = Instant::now();
        if sent
            .get()
            .is_none_or(|(last, at)| last != notch || now.duration_since(at) > RESEND)
        {
            sent.set(Some((notch, now)));
            view.evaluate_javascript(
                &format!("window.__KIUB_WHEEL_NOTCH__={notch};"),
                None,
                None,
                None::<&gtk::gio::Cancellable>,
                |_| {},
            );
        }
        gtk::glib::Propagation::Proceed
    });
}
