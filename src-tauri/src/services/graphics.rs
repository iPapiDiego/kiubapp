//! Rendimiento gráfico en Linux: preferencia guardada y decisiones puras (probadas
//! en cualquier sistema). La detección real vive en `platform::linux_graphics`.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

/// Identificador de la app: carpeta de datos antes de que exista `AppHandle`.
pub const APP_IDENTIFIER: &str = "com.whatsapp-app.desktop";
const FILE: &str = "graphics.json";

/// Ajuste «Rendimiento gráfico».
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum GraphicsMode {
    #[default]
    Automatic,
    Compatible,
}

/// Ajuste «Barra de la ventana».
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum TitlebarStyle {
    /// La pinta la interfaz, con el mismo velo y desenfoque que la ventana.
    Integrated,
    System,
    /// Nadie ha elegido: se decide al arrancar (`graphics_plan::default_titlebar`). No se guarda.
    #[default]
    Auto,
}

impl TitlebarStyle {
    fn is_auto(&self) -> bool {
        *self == Self::Auto
    }
}

/// Variante de la prueba de rendimiento, para un solo arranque.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum GraphicsTest {
    Compatible,
    Cpu,
}

#[derive(Debug, Default, Serialize, Deserialize)]
pub struct Preferences {
    #[serde(default)]
    pub mode: GraphicsMode,
    /// Se guarda como `bar`: la clave antigua `titlebar` se escribía siempre con el valor
    /// por defecto de entonces (integrada), así que no dice que nadie la eligiera.
    #[serde(
        default,
        rename = "bar",
        skip_serializing_if = "TitlebarStyle::is_auto"
    )]
    pub titlebar: TitlebarStyle,
    /// `None`: lo que convenga al equipo.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub transparency: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub test: Option<GraphicsTest>,
    /// «Fluidez alta» (experimental). Apagada salvo que se encienda.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub fluid: bool,
}

/// En los escritorios en mosaico la barra integrada no se dibuja.
pub fn is_tiling(desktop: &str) -> bool {
    matches!(desktop, "Sway" | "Hyprland" | "niri" | "i3")
}

/// Orden de botones de GTK reducido a nombres conocidos: va dentro de un script.
pub fn button_layout(value: &str) -> String {
    value
        .split(':')
        .take(2)
        .map(|side| {
            side.split(',')
                .filter(|name| matches!(*name, "minimize" | "maximize" | "close"))
                .collect::<Vec<_>>()
                .join(",")
        })
        .collect::<Vec<_>>()
        .join(":")
}

/// Lo que se sabe del equipo antes de crear la webview.
#[derive(Debug, Clone, Copy, Default)]
pub struct Hardware {
    pub nvidia_proprietary: bool,
    pub software: bool,
    pub wayland: bool,
    /// WebKitGTK ya trae el arreglo de sincronización explícita (2.54.2 o posterior).
    pub explicit_sync_fixed: bool,
}

/// Primera versión con la corrección de WebKit (bug 324551, llevada a 2.54 el 2026-10-09).
pub const EXPLICIT_SYNC_FIXED: (u32, u32, u32) = (2, 54, 2);

/// Variables de entorno que conviene fijar. Solo NVIDIA propietaria o «Compatible».
/// Fuente: https://v2.tauri.app/develop/debug/linux-graphics/
pub fn environment(mode: GraphicsMode, hardware: Hardware) -> Vec<&'static str> {
    const DMABUF: &str = "WEBKIT_DISABLE_DMABUF_RENDERER";
    const EXPLICIT_SYNC: &str = "__NV_DISABLE_EXPLICIT_SYNC";
    let mut names = Vec::new();
    if hardware.nvidia_proprietary && hardware.wayland && !hardware.explicit_sync_fixed {
        names.push(EXPLICIT_SYNC);
    }
    if mode == GraphicsMode::Compatible || (hardware.nvidia_proprietary && !hardware.wayland) {
        names.push(DMABUF);
    }
    names
}

/// La ventana solo nace transparente si el equipo puede pintarla sin penalizarse.
pub fn can_be_transparent(mode: GraphicsMode, software: bool, composited_rgba: bool) -> bool {
    composited_rgba && !software && mode == GraphicsMode::Automatic
}

/// Variables gráficas puestas en el entorno, para el informe: solo el nombre y, si el
/// valor es `0` o `1`, también el valor. Nunca se copia otro texto del entorno.
pub fn environment_report(vars: impl Iterator<Item = (String, String)>) -> Vec<String> {
    const PREFIXES: [&str; 4] = ["WEBKIT_", "__NV_", "LIBGL_", "GSK_"];
    let mut names: Vec<String> = vars
        .filter(|(name, _)| {
            name == "GDK_BACKEND" || PREFIXES.iter().any(|prefix| name.starts_with(prefix))
        })
        .map(|(name, value)| match value.as_str() {
            "0" | "1" => format!("{name}={value}"),
            _ => format!("{name} (otro valor)"),
        })
        .collect();
    names.sort();
    names
}

/// Carpeta de datos según la especificación XDG.
pub fn data_dir(xdg_data_home: Option<PathBuf>, home: Option<PathBuf>) -> Option<PathBuf> {
    xdg_data_home
        .filter(|path| path.is_absolute())
        .or_else(|| home.map(|home| home.join(".local/share")))
        .map(|base| base.join(APP_IDENTIFIER))
}

pub fn load(dir: &Path) -> Preferences {
    std::fs::read(dir.join(FILE))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<Preferences>(&bytes).ok())
        .unwrap_or_default()
}

/// Cambia un ajuste sin perder los demás.
pub fn update(dir: &Path, change: impl FnOnce(&mut Preferences)) -> std::io::Result<()> {
    let mut preferences = load(dir);
    change(&mut preferences);
    std::fs::write(dir.join(FILE), serde_json::to_vec(&preferences)?)
}

/// Muesca de una rueda de ratón (GTK la da entera); touchpad y alta resolución, no.
pub fn is_wheel_notch(mouse: bool, delta_x: f64, delta_y: f64) -> bool {
    mouse && delta_x == 0.0 && delta_y.abs() >= 0.99
}

/// Nombre de escritorio de una lista cerrada: nunca se devuelve texto del entorno.
pub fn desktop_name(value: &str) -> &'static str {
    const KNOWN: [(&str, &str); 12] = [
        ("kde", "KDE Plasma"),
        ("gnome", "GNOME"),
        ("xfce", "Xfce"),
        ("cinnamon", "Cinnamon"),
        ("mate", "MATE"),
        ("hyprland", "Hyprland"),
        ("sway", "Sway"),
        ("cosmic", "COSMIC"),
        ("lxqt", "LXQt"),
        ("niri", "niri"),
        ("i3", "i3"),
        ("budgie", "Budgie"),
    ];
    let value = value.to_ascii_lowercase();
    KNOWN
        .iter()
        .find(|(key, _)| value.split(':').any(|part| part.ends_with(key)))
        .map_or("Otro", |(_, name)| name)
}

#[cfg(test)]
mod tests {
    use super::*;

    const AMD: Hardware = Hardware {
        nvidia_proprietary: false,
        software: false,
        wayland: true,
        explicit_sync_fixed: false,
    };

    #[test]
    fn no_fuerza_nada_fuera_de_nvidia() {
        assert!(environment(GraphicsMode::Automatic, AMD).is_empty());
    }

    #[test]
    fn nvidia_elige_segun_la_sesion() {
        let wayland = Hardware {
            nvidia_proprietary: true,
            ..AMD
        };
        let x11 = Hardware {
            wayland: false,
            ..wayland
        };
        assert_eq!(
            environment(GraphicsMode::Automatic, wayland),
            ["__NV_DISABLE_EXPLICIT_SYNC"]
        );
        assert_eq!(
            environment(GraphicsMode::Automatic, x11),
            ["WEBKIT_DISABLE_DMABUF_RENDERER"]
        );
    }

    #[test]
    fn con_webkit_corregido_no_toca_la_sincronizacion() {
        let nuevo = Hardware {
            nvidia_proprietary: true,
            explicit_sync_fixed: true,
            ..AMD
        };
        assert!(environment(GraphicsMode::Automatic, nuevo).is_empty());
        assert!((2, 54, 5) >= EXPLICIT_SYNC_FIXED && (2, 54, 1) < EXPLICIT_SYNC_FIXED);
    }

    #[test]
    fn compatible_desactiva_dmabuf_y_transparencia() {
        assert_eq!(
            environment(GraphicsMode::Compatible, AMD),
            ["WEBKIT_DISABLE_DMABUF_RENDERER"]
        );
        assert!(!can_be_transparent(GraphicsMode::Compatible, false, true));
        assert!(!can_be_transparent(GraphicsMode::Automatic, true, true));
        assert!(!can_be_transparent(GraphicsMode::Automatic, false, false));
        assert!(can_be_transparent(GraphicsMode::Automatic, false, true));
    }

    #[test]
    fn solo_la_muesca_de_raton_se_anima() {
        assert!(is_wheel_notch(true, 0.0, 1.5) && is_wheel_notch(true, 0.0, -1.0));
        assert!(!is_wheel_notch(false, 0.0, 1.5), "touchpad");
        assert!(!is_wheel_notch(true, 0.0, 0.125), "alta resolución");
        assert!(!is_wheel_notch(true, 1.5, 0.0), "horizontal");
    }

    #[test]
    fn los_ajustes_no_se_pisan_y_la_barra_se_sanea() {
        let dir = std::env::temp_dir().join(format!("kiub-graphics-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        update(&dir, |p| p.titlebar = TitlebarStyle::System).unwrap();
        update(&dir, |p| p.mode = GraphicsMode::Compatible).unwrap();
        assert_eq!(load(&dir).titlebar, TitlebarStyle::System);
        assert_eq!(load(&dir).mode, GraphicsMode::Compatible);
        std::fs::remove_dir_all(&dir).unwrap();
        assert_eq!(button_layout("icon:minimize,close"), ":minimize,close");
        assert_eq!(button_layout("close'};alert(1)//:"), ":");
        assert!(is_tiling("Sway") && !is_tiling("KDE Plasma"));
    }

    #[test]
    fn el_identificador_coincide_con_la_configuracion() {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
        assert_eq!(config["identifier"], APP_IDENTIFIER);
    }

    #[test]
    fn el_informe_de_entorno_no_copia_valores() {
        let vars = [
            ("WEBKIT_DISABLE_DMABUF_RENDERER", "1"),
            ("GDK_BACKEND", "x11"),
            ("HOME", "/home/alguien"),
            ("__NV_DISABLE_EXPLICIT_SYNC", "0"),
        ];
        let report = environment_report(vars.iter().map(|(k, v)| (k.to_string(), v.to_string())));
        assert_eq!(
            report,
            [
                "GDK_BACKEND (otro valor)",
                "WEBKIT_DISABLE_DMABUF_RENDERER=1",
                "__NV_DISABLE_EXPLICIT_SYNC=0",
            ]
        );
    }

    #[test]
    fn escritorio_de_lista_cerrada() {
        assert_eq!(desktop_name("ubuntu:GNOME"), "GNOME");
        assert_eq!(desktop_name("KDE"), "KDE Plasma");
        assert_eq!(desktop_name("algo-propio"), "Otro");
    }
}
