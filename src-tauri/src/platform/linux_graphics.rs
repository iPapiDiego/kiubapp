//! Detección gráfica de Linux y ajuste seguro antes de crear la webview.

use crate::services::graphics::{self, GraphicsMode, Hardware};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

static STARTUP: OnceLock<(GraphicsMode, Hardware)> = OnceLock::new();
static TRANSPARENT: OnceLock<bool> = OnceLock::new();
static BLUR: OnceLock<bool> = OnceLock::new();

fn env_dir(name: &str) -> Option<PathBuf> {
    std::env::var_os(name).map(PathBuf::from)
}

fn data_dir() -> Option<PathBuf> {
    graphics::data_dir(env_dir("XDG_DATA_HOME"), env_dir("HOME"))
}

fn has_render_node() -> bool {
    std::fs::read_dir("/dev/dri").is_ok_and(|entries| {
        entries
            .flatten()
            .any(|entry| entry.file_name().to_string_lossy().starts_with("renderD"))
    })
}

fn detect() -> Hardware {
    Hardware {
        nvidia_proprietary: Path::new("/proc/driver/nvidia/version").exists(),
        software: !has_render_node()
            || std::env::var("LIBGL_ALWAYS_SOFTWARE").is_ok_and(|value| value == "1"),
        // Con GDK_BACKEND=x11 (lo pone el AppImage) la app va por XWayland.
        wayland: std::env::var_os("WAYLAND_DISPLAY").is_some()
            && !std::env::var("GDK_BACKEND").is_ok_and(|value| value.starts_with("x11")),
        explicit_sync_fixed: webkit_version() >= graphics::EXPLICIT_SYNC_FIXED,
    }
}

/// Fija las variables de WebKitGTK. Se llama lo primero, antes de crear hilos,
/// y respeta lo que la persona ya haya puesto.
pub fn prepare() {
    let mode = data_dir().map_or_else(Default::default, |dir| graphics::load_mode(&dir));
    let hardware = detect();
    for name in graphics::environment(mode, hardware) {
        if std::env::var_os(name).is_none() {
            std::env::set_var(name, "1");
        }
    }
    let _ = STARTUP.set((mode, hardware));
}

/// Decide (una vez, con GTK ya iniciado) si la ventana puede ser transparente.
pub fn window_transparency() -> bool {
    *TRANSPARENT.get_or_init(|| {
        let composited_rgba = gtk::gdk::Screen::default()
            .is_some_and(|screen| screen.is_composited() && screen.rgba_visual().is_some());
        let (mode, hardware) = STARTUP.get().copied().unwrap_or_default();
        graphics::can_be_transparent(mode, hardware.software, composited_rgba)
    })
}

fn webkit_version() -> (u32, u32, u32) {
    // SAFETY: funciones de WebKitGTK sin argumentos ni estado.
    unsafe {
        (
            webkit2gtk::ffi::webkit_get_major_version(),
            webkit2gtk::ffi::webkit_get_minor_version(),
            webkit2gtk::ffi::webkit_get_micro_version(),
        )
    }
}

/// Datos técnicos sin nada personal, para «Acerca de».
pub fn report() -> crate::commands::graphics::GraphicsStatus {
    let (major, minor, micro) = webkit_version();
    let (startup_mode, hardware) = STARTUP.get().copied().unwrap_or_default();
    let mode = data_dir().map_or(startup_mode, |dir| graphics::load_mode(&dir));
    crate::commands::graphics::GraphicsStatus {
        mode,
        window_transparent: window_transparency(),
        session: if hardware.wayland { "Wayland" } else { "X11" },
        desktop: graphics::desktop_name(&std::env::var("XDG_CURRENT_DESKTOP").unwrap_or_default()),
        accelerated: !hardware.software,
        nvidia: hardware.nvidia_proprietary,
        webkit_version: format!("{major}.{minor}.{micro}"),
        backend: super::linux_blur::backend_name(),
        blur: BLUR.get().copied().unwrap_or(false),
        app_image: std::env::var_os("APPIMAGE").is_some(),
    }
}

/// Pide el desenfoque del escritorio si la ventana es transparente («Compatible» no lo es).
pub fn setup_blur(window: &tauri::Window) -> bool {
    *BLUR.get_or_init(|| {
        window_transparency()
            && window
                .gtk_window()
                .is_ok_and(|gtk| super::linux_blur::setup(&gtk))
    })
}

/// Guarda el ajuste; se aplica al reiniciar.
pub fn save_mode(mode: GraphicsMode) -> std::io::Result<()> {
    let dir = data_dir().ok_or(std::io::ErrorKind::NotFound)?;
    graphics::save_mode(&dir, mode)
}
