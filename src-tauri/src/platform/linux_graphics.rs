//! Detección gráfica de Linux y ajuste seguro antes de crear la webview.

use crate::services::graphics::{
    self, GraphicsMode, GraphicsTest, Hardware, Preferences, TitlebarStyle,
};
use crate::services::graphics_plan::{self, Overrides, Plan};
use crate::services::startup;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

static STARTUP: OnceLock<Startup> = OnceLock::new();
static TRANSPARENT: OnceLock<bool> = OnceLock::new();
static BLUR: OnceLock<bool> = OnceLock::new();

#[derive(Default)]
struct Startup {
    hardware: Hardware,
    plan: Plan,
    /// Por qué se abrió en modo seguro: `manual`, `auto` o nada.
    safe: &'static str,
}

fn startup() -> Option<&'static Startup> {
    STARTUP.get()
}

fn titlebar() -> TitlebarStyle {
    startup().map(|s| s.plan.titlebar).unwrap_or_default()
}

/// Variantes de diagnóstico y prueba: no cuentan para el vigía de arranque.
fn diagnosing() -> bool {
    env_on("KIUB_DIAGNOSTICO")
}
const CPU_PAINTING: &str = "WEBKIT_SKIA_ENABLE_CPU_RENDERING";

fn saved_preferences() -> Preferences {
    data_dir().map_or_else(Default::default, |dir| graphics::load(&dir))
}

/// La app crea la ventana sin decoración del sistema.
pub fn own_frame() -> bool {
    titlebar() == TitlebarStyle::Integrated
}

/// La interfaz pinta la barra (en mosaico no hay ninguna).
pub fn web_titlebar() -> bool {
    own_frame() && !graphics::is_tiling(desktop())
}

fn desktop() -> &'static str {
    graphics::desktop_name(&std::env::var("XDG_CURRENT_DESKTOP").unwrap_or_default())
}

fn env_on(name: &str) -> bool {
    std::env::var(name).is_ok_and(|value| !value.is_empty() && value != "0")
}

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

fn safe_reason() -> &'static str {
    if std::env::args().any(|arg| arg == "--modo-seguro") || env_on("KIUB_MODO_SEGURO") {
        "manual"
    } else if !diagnosing() && data_dir().is_some_and(|dir| startup::previous_failed(&dir)) {
        "auto"
    } else {
        ""
    }
}

/// Fija las variables de WebKitGTK. Se llama lo primero, antes de crear hilos,
/// y respeta lo que la persona ya haya puesto.
pub fn prepare() {
    let mut saved = saved_preferences();
    let mut cpu_test = false;
    // La variante de la prueba vale un solo arranque: se borra antes de aplicarla.
    if let (Some(test), Some(dir)) = (saved.test, data_dir()) {
        if graphics::update(&dir, |p| p.test = None).is_ok() {
            match test {
                GraphicsTest::Compatible => saved.mode = GraphicsMode::Compatible,
                GraphicsTest::Cpu => cpu_test = true,
            }
        }
    }
    let hardware = detect();
    let safe = safe_reason();
    let webkit_off = env_on(graphics_plan::DMABUF_VAR) || env_on("WEBKIT_DISABLE_COMPOSITING_MODE");
    let overrides = Overrides::read(|name| std::env::var(name).ok());
    let plan = graphics_plan::plan(&saved, hardware, overrides, !safe.is_empty(), webkit_off);
    if plan.cpu || cpu_test {
        std::env::set_var(CPU_PAINTING, "1");
    }
    for name in &plan.variables {
        if std::env::var_os(name).is_none() {
            std::env::set_var(name, "1");
        }
    }
    let _ = STARTUP.set(Startup {
        hardware,
        plan,
        safe,
    });
}

/// Deja la marca del vigía. Solo llega aquí la instancia principal.
pub fn mark_starting() {
    if let (false, Some(dir)) = (diagnosing(), data_dir()) {
        if startup::begin(&dir).is_err() {
            eprintln!("No se pudo preparar el vigía de arranque");
        }
    }
}

/// La interfaz se pintó y sigue viva.
pub fn confirm_started() -> std::io::Result<()> {
    data_dir().map_or(Ok(()), |dir| startup::confirm(&dir))
}

/// Decide (una vez, con GTK ya iniciado) si la ventana puede ser transparente.
pub fn window_transparency() -> bool {
    *TRANSPARENT.get_or_init(|| startup().is_some_and(|s| s.plan.transparent) && composited())
}

fn composited() -> bool {
    gtk::gdk::Screen::default()
        .is_some_and(|screen| screen.is_composited() && screen.rgba_visual().is_some())
}

/// Aplica a la vista recién creada lo que no se puede fijar con variables.
pub fn tune_webview(webview: &tauri::Webview) {
    if startup().is_some_and(|s| !s.plan.damage) {
        let _ = webview.with_webview(|platform| super::linux_damage::disable(&platform.inner()));
    }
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
    let hardware = startup().map(|s| s.hardware).unwrap_or_default();
    let saved = saved_preferences();
    crate::commands::graphics::GraphicsStatus {
        mode: saved.mode,
        titlebar: saved.titlebar,
        transparency_available: composited()
            && startup().is_some_and(|s| s.plan.transparency_allowed),
        transparency_wanted: saved.transparency.unwrap_or(!hardware.nvidia_proprietary),
        safe_mode: startup().is_some_and(|s| !s.safe.is_empty()),
        damage: startup().is_none_or(|s| s.plan.damage),
        dmabuf: !env_on("WEBKIT_DISABLE_DMABUF_RENDERER"),
        cpu_painting: env_on(CPU_PAINTING) || hardware.software,
        build: option_env!("GITHUB_SHA")
            .and_then(|sha| sha.get(..7))
            .unwrap_or("local"),
        window_transparent: window_transparency(),
        session: if hardware.wayland { "Wayland" } else { "X11" },
        desktop: desktop(),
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
        startup().is_some_and(|s| s.plan.blur)
            && window_transparency()
            && window
                .gtk_window()
                .is_ok_and(|gtk| super::linux_blur::setup(&gtk))
    })
}

/// Datos que la página necesita antes de pintar.
pub fn bootstrap(blur: bool) -> String {
    let transparent = window_transparency();
    let titlebar = web_titlebar();
    let buttons = super::linux_window::button_layout();
    let safe = startup().map_or("", |s| s.safe);
    let contain = startup().is_none_or(|s| s.plan.contain);
    let paint_test = env_on("KIUB_PRUEBA_PINTADO");
    format!(
        "window.__KIUB_GRAPHICS__={{windowTransparent:{transparent},blur:{blur},titlebar:{titlebar},buttons:'{buttons}',safeMode:'{safe}',contain:{contain},paintTest:{paint_test}}};"
    )
}

/// Guarda un ajuste; se aplica al reiniciar.
pub fn save(change: impl FnOnce(&mut Preferences)) -> std::io::Result<()> {
    let dir = data_dir().ok_or(std::io::ErrorKind::NotFound)?;
    std::fs::create_dir_all(&dir)?;
    graphics::update(&dir, change)
}
