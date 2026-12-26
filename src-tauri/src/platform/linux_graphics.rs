//! Detección gráfica de Linux y ajuste seguro antes de crear la webview.

use crate::services::graphics::{
    self, GraphicsMode, GraphicsTest, Hardware, Preferences, TitlebarStyle,
};
use crate::services::graphics_plan::{self, Overrides, Plan};
use crate::services::{fluidity, startup};
use gtk::gdk::prelude::MonitorExt;
use std::os::unix::fs::FileTypeExt;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::OnceLock;
use webkit2gtk::SettingsExt;

static STARTUP: OnceLock<Startup> = OnceLock::new();
static TRANSPARENT: OnceLock<bool> = OnceLock::new();
static BLUR: OnceLock<bool> = OnceLock::new();

#[derive(Default)]
struct Startup {
    hardware: Hardware,
    /// Modo de este arranque (incluye la prueba de «Compatible»).
    mode: GraphicsMode,
    plan: Plan,
    /// Por qué se abrió en modo seguro: `manual`, `auto` o nada.
    safe: &'static str,
    /// Variables gráficas que ya traía el entorno, antes de que la app ponga las suyas.
    environment: Vec<String>,
}

fn startup() -> Option<&'static Startup> {
    STARTUP.get()
}

/// La barra de este arranque. La automática exige GTK iniciado, así que se resuelve aquí
/// (una vez) y no en el plan.
fn titlebar() -> TitlebarStyle {
    static RESOLVED: OnceLock<TitlebarStyle> = OnceLock::new();
    let Some(s) = startup() else {
        return TitlebarStyle::System;
    };
    match s.plan.titlebar {
        TitlebarStyle::Auto => *RESOLVED.get_or_init(|| {
            graphics_plan::default_titlebar(
                s.mode,
                gpu_compositing(s.hardware.software),
                graphics::is_tiling(desktop()),
            )
        }),
        chosen => chosen,
    }
}

/// Variantes de diagnóstico y prueba: no cuentan para el vigía de arranque.
fn diagnosing() -> bool {
    env_on("KIUB_DIAGNOSTICO")
}
const GDK_GL: &str = "GDK_GL";
static OWN_GDK_GL: AtomicBool = AtomicBool::new(false);
static FLUID: AtomicBool = AtomicBool::new(false);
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
    if !graphics_plan::wayland_session(
        |name| std::env::var(name).ok(),
        |path| std::fs::metadata(path).is_ok_and(|meta| meta.file_type().is_socket()),
    ) {
        refuse_without_wayland();
    }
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
    let environment = graphics::environment_report(
        std::env::vars_os()
            .filter_map(|(k, v)| Some((k.into_string().ok()?, v.to_string_lossy().into_owned()))),
    );
    // Solo Wayland: pisa cualquier GDK_BACKEND=x11 (hook del AppImage o de la sesión)
    // antes de que GTK lo lea. El informe ya guardó lo que traía el entorno.
    std::env::set_var("GDK_BACKEND", "wayland");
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
    if plan.gles && std::env::var_os(GDK_GL).is_none() {
        std::env::set_var(GDK_GL, "gles");
        OWN_GDK_GL.store(true, Ordering::Relaxed);
    }
    // Un arranque que falló apaga «Fluidez alta» también para los siguientes.
    if fluidity::turns_off(safe, saved.fluid) {
        if let Some(dir) = data_dir() {
            let _ = graphics::update(&dir, |p| p.fluid = false);
            saved.fluid = false;
        }
    }
    let conditions = fluidity::Conditions {
        enabled: fluidity::requested(std::env::var("KIUB_FLUIDEZ").ok().as_deref(), saved.fluid),
        wayland: true,
        nvidia: hardware.nvidia_proprietary,
        safe_mode: !safe.is_empty(),
        vblank_unsupported: false,
        webkit: webkit_version(),
    };
    // La tarjeta solo se abre si todo lo demás ya se cumple.
    let fluid = fluidity::active(fluidity::Conditions {
        vblank_unsupported: true,
        ..conditions
    }) && fluidity::active(fluidity::Conditions {
        vblank_unsupported: super::linux_vblank::driver_lacks_vblank(),
        ..conditions
    });
    FLUID.store(fluid, Ordering::Relaxed);
    let _ = STARTUP.set(Startup {
        hardware,
        mode: saved.mode,
        plan,
        safe,
        environment,
    });
}

/// Sin sesión Wayland no se inicia GTK ni se crea ventana: se avisa por stderr y, si hay
/// escritorio X11, con un diálogo del sistema (zenity/kdialog/xmessage) que no depende de
/// la GTK de la app; si no hay diálogo, notificación por D-Bus. Después sale con código 1.
fn refuse_without_wayland() -> ! {
    let notice = graphics_plan::WAYLAND_REQUIRED;
    eprintln!("{notice}");
    let mut shown = false;
    let has_display = std::env::var_os("DISPLAY").is_some_and(|value| !value.is_empty());
    if has_display {
        let dialogs: [(&str, &[&str]); 3] = [
            (
                "zenity",
                &["--error", "--no-markup", "--title", "KiubApp", "--text"],
            ),
            ("kdialog", &["--title", "KiubApp", "--error"]),
            ("xmessage", &["-center", "-title", "KiubApp"]),
        ];
        for (program, args) in dialogs {
            // Se quita GDK_BACKEND para que el diálogo elija el backend de su escritorio.
            let status = std::process::Command::new(program)
                .env_remove("GDK_BACKEND")
                .args(args)
                .arg(notice)
                .status();
            if status.is_ok() {
                shown = true;
                break;
            }
        }
    }
    if !shown && std::env::var_os("DBUS_SESSION_BUS_ADDRESS").is_some() {
        let _ = std::process::Command::new("notify-send")
            .env_remove("GDK_BACKEND")
            .args([
                "-u",
                "critical",
                "-a",
                "KiubApp",
                "KiubApp necesita Wayland",
            ])
            .arg(notice)
            .status();
    }
    std::process::exit(1);
}

/// Si WebKit compone con la GPU. Lo dice el propio motor: sin GPU utilizable (por ejemplo,
/// sin DMABUF) su política de aceleración es `Never`. El dibujo por software de Mesa no lo
/// refleja, así que se descarta aparte. Exige GTK iniciado.
fn gpu_compositing(software: bool) -> bool {
    !software
        && webkit2gtk::Settings::new().hardware_acceleration_policy()
            != webkit2gtk::HardwareAccelerationPolicy::Never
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

/// Con GTK iniciado y antes de crear la vista: arranca el reloj al ritmo del monitor.
pub fn arm_fluidity() {
    if !FLUID.load(Ordering::Relaxed) {
        return;
    }
    let fastest = gtk::gdk::Display::default().and_then(|display| {
        (0..display.n_monitors())
            .filter_map(|index| display.monitor(index))
            .map(|monitor| (monitor.refresh_rate() as u32 + 500) / 1000)
            .max()
    });
    let wanted = std::env::var("KIUB_FLUIDEZ_HZ")
        .ok()
        .and_then(|hz| hz.parse().ok());
    match fastest.and_then(|hz| fluidity::pace(hz, wanted)) {
        Some(hz) => super::linux_vblank::arm(hz),
        None => FLUID.store(false, Ordering::Relaxed),
    }
}

/// Si «Fluidez alta» está puesta en esta ejecución.
pub fn fluid_active() -> bool {
    FLUID.load(Ordering::Relaxed)
}

/// Si esta ejecución pidió a GTK que componga con OpenGL ES.
pub fn uses_gles() -> bool {
    startup().is_some_and(|s| s.plan.gles)
}

/// Aplica a la vista recién creada lo que no se puede fijar con variables.
pub fn tune_webview(webview: &tauri::Webview) {
    // GDK ya lo leyó al iniciarse: se retira para que no lo hereden otros programas.
    if OWN_GDK_GL.swap(false, Ordering::Relaxed) {
        std::env::remove_var(GDK_GL);
    }
    super::linux_measure::watch(webview);
    let _ = webview.with_webview(|platform| super::linux_wheel::watch(&platform.inner()));
    let damage = startup().is_some_and(|s| !s.plan.damage);
    let fluid = fluid_active();
    if fluid {
        let _ = webview.with_webview(|platform| super::linux_pacing::watch(&platform.inner()));
    }
    if damage || fluid {
        let _ = webview.with_webview(move |platform| {
            super::linux_webkit::restart_without(&platform.inner(), damage, fluid)
        });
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
        titlebar: match saved.titlebar {
            TitlebarStyle::Auto => titlebar(),
            chosen => chosen,
        },
        transparency_available: composited()
            && startup().is_some_and(|s| s.plan.transparency_allowed),
        transparency_wanted: saved
            .transparency
            .unwrap_or_else(graphics_plan::transparency_by_default),
        safe_mode: startup().is_some_and(|s| !s.safe.is_empty()),
        damage: startup().is_none_or(|s| s.plan.damage),
        fluid_wanted: saved.fluid,
        fluid_active: fluid_active(),
        dmabuf: !env_on("WEBKIT_DISABLE_DMABUF_RENDERER"),
        cpu_painting: env_on(CPU_PAINTING) || hardware.software,
        build: option_env!("GITHUB_SHA")
            .and_then(|sha| sha.get(..7))
            .unwrap_or("local"),
        window_transparent: window_transparency(),
        session: "Wayland",
        desktop: desktop(),
        accelerated: gpu_compositing(hardware.software),
        environment: startup().map(|s| s.environment.clone()).unwrap_or_default(),
        nvidia: hardware.nvidia_proprietary,
        webkit_version: format!("{major}.{minor}.{micro}"),
        backend: "Wayland nativo",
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
    if diagnosing() {
        // Lo recoge `kiubapp-diagnostico`.
        let software = startup().is_some_and(|s| s.hardware.software);
        let gpu = if gpu_compositing(software) {
            "sí"
        } else {
            "no"
        };
        println!("kiub-gpu: {gpu}");
    }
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
