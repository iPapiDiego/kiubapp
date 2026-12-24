//! Panel de medida, solo con `KIUB_MEDIR=1`: durante 10 s desde el primer desplazamiento
//! anota cifras (GTK y página) y las guarda en `KIUB_MEDIR_DIR`.

use crate::services::measure::{self, Page, Report, Scroll, Window};
use gtk::gdk::{InputSource, ScrollDirection, WindowState};
use gtk::prelude::*;
use javascriptcore::ValueExt;
use std::cell::{Cell, RefCell};
use std::path::PathBuf;
use std::rc::Rc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use webkit2gtk::{WebView, WebViewExt};

const SCRIPT: &str = include_str!("linux_measure.js");
const LENGTH: Duration = Duration::from_secs(10);

#[derive(Default)]
struct Run {
    start: Option<Instant>,
    scrolls: Vec<Scroll>,
    paints: Vec<f64>,
}

fn millis(since: Instant) -> f64 {
    since.elapsed().as_secs_f64() * 1000.0
}

fn evaluate(view: &WebView, script: &str, done: impl FnOnce(Option<String>) + 'static) {
    view.evaluate_javascript(
        script,
        None,
        None,
        None::<&gtk::gio::Cancellable>,
        |result| done(result.ok().map(|value| value.to_str().to_string())),
    );
}

fn window_facts(view: &WebView) -> Window {
    let top = view.toplevel().and_then(|top| top.window());
    Window {
        width: view.allocated_width(),
        height: view.allocated_height(),
        scale: view.scale_factor(),
        maximized: top.is_some_and(|w| w.state().contains(WindowState::MAXIMIZED)),
        transparent: super::linux_graphics::window_transparency(),
        gles: super::linux_graphics::uses_gles(),
    }
}

fn finish(view: &WebView, run: &Rc<RefCell<Run>>) {
    let taken = std::mem::take(&mut *run.borrow_mut());
    let window = window_facts(view);
    evaluate(view, "window.__kiubMedir.stop()", move |json| {
        let page: Page = json
            .and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or_default();
        let report = Report::new(window, taken.scrolls, taken.paints, page);
        let secs = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |d| d.as_secs());
        let dir = std::env::var_os("KIUB_MEDIR_DIR").map(PathBuf::from);
        let saved = dir.map(|dir| measure::save(&dir, &format!("medida-{secs}.json"), &report));
        if !matches!(saved, Some(Ok(_))) {
            eprintln!("No se pudo guardar la medida (KIUB_MEDIR_DIR)");
        }
    });
}

fn scroll_of(event: &gtk::gdk::EventScroll, t_ms: f64) -> Scroll {
    let device = match event.source_device().map(|d| d.source()) {
        Some(InputSource::Mouse) => 0,
        Some(InputSource::Touchpad) => 1,
        Some(InputSource::Trackpoint) => 2,
        _ => 3,
    };
    let (dx, dy) = match event.direction() {
        ScrollDirection::Up => (0.0, -1.0),
        ScrollDirection::Down => (0.0, 1.0),
        _ => event.delta(),
    };
    let notch = crate::services::graphics::is_wheel_notch(device == 0, dx, dy);
    Scroll {
        t_ms,
        dx,
        dy,
        device,
        notch,
    }
}

pub fn watch(webview: &tauri::Webview) {
    if std::env::var_os("KIUB_MEDIR").is_none_or(|v| v != "1") {
        return;
    }
    let _ = webview.with_webview(|platform| attach(&platform.inner()));
}

fn attach(view: &WebView) {
    let run = Rc::new(RefCell::new(Run::default()));
    let painted = run.clone();
    view.connect_draw(move |_, _| {
        let mut run = painted.borrow_mut();
        if let Some(start) = run.start {
            run.paints.push(millis(start));
        }
        gtk::glib::Propagation::Proceed
    });
    let previous = Cell::new(None);
    view.connect_scroll_event(move |view, event| {
        // WebKit devuelve a GTK los eventos que la página no consume: no se cuentan dos veces.
        let key = (event.time(), event.delta());
        if previous.replace(Some(key)) == Some(key) {
            return gtk::glib::Propagation::Proceed;
        }
        let started = run.borrow().start;
        let start = started.unwrap_or_else(|| {
            let now = Instant::now();
            run.borrow_mut().start = Some(now);
            evaluate(
                view,
                &format!("{SCRIPT};window.__kiubMedir.start()"),
                |_| {},
            );
            let (view, run) = (view.clone(), run.clone());
            gtk::glib::timeout_add_local_once(LENGTH, move || finish(&view, &run));
            now
        });
        let scroll = scroll_of(event, millis(start));
        run.borrow_mut().scrolls.push(scroll);
        gtk::glib::Propagation::Proceed
    });
    // El cartel aparece en cuanto la página está, sin medir todavía.
    let view = view.clone();
    gtk::glib::timeout_add_local_once(Duration::from_secs(4), move || {
        evaluate(&view, SCRIPT, |_| {});
    });
}
