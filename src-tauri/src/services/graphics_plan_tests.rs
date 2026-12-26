use super::*;

const AMD: Hardware = Hardware {
    nvidia_proprietary: false,
    software: false,
    explicit_sync_fixed: true,
};
const NVIDIA: Hardware = Hardware {
    nvidia_proprietary: true,
    ..AMD
};

fn auto(hardware: Hardware) -> Plan {
    plan(
        &Preferences::default(),
        hardware,
        Overrides::default(),
        false,
        false,
    )
}

#[test]
fn por_defecto_barra_automatica() {
    assert_eq!(auto(AMD).titlebar, TitlebarStyle::Auto);
    assert!(auto(AMD).transparent && auto(AMD).damage);
}

#[test]
fn con_nvidia_la_transparencia_nace_encendida_y_se_puede_apagar() {
    let encendida = auto(NVIDIA);
    assert!(encendida.transparent && !encendida.damage);
    let saved = Preferences {
        transparency: Some(false),
        ..Preferences::default()
    };
    let apagada = plan(&saved, NVIDIA, Overrides::default(), false, false);
    assert!(!apagada.transparent && apagada.transparency_allowed && apagada.damage);
}

#[test]
fn sin_dmabuf_nunca_hay_transparencia() {
    let saved = Preferences {
        transparency: Some(true),
        ..Preferences::default()
    };
    let compatible = Preferences {
        mode: GraphicsMode::Compatible,
        transparency: Some(true),
        ..Preferences::default()
    };
    let resultado = plan(&compatible, NVIDIA, Overrides::default(), false, false);
    assert!(!resultado.transparent && !resultado.transparency_allowed);
    assert!(!plan(&saved, AMD, Overrides::default(), false, true).transparent);
}

#[test]
fn el_modo_seguro_gana_a_todo() {
    let saved = Preferences {
        titlebar: TitlebarStyle::Integrated,
        transparency: Some(true),
        ..Preferences::default()
    };
    let forzado = Overrides {
        transparency: Some(true),
        titlebar: Some(TitlebarStyle::Integrated),
        dmabuf: Some(true),
        ..Overrides::default()
    };
    let resultado = plan(&saved, AMD, forzado, true, false);
    assert_eq!(resultado.titlebar, TitlebarStyle::System);
    assert!(!resultado.transparent);
    assert!(resultado.variables.contains(&DMABUF_VAR));
}

#[test]
fn las_variantes_se_leen_de_variables() {
    let leidas = Overrides::read(|name| match name {
        "KIUB_BARRA" => Some("integrada".into()),
        "KIUB_TRANSPARENCIA" => Some("1".into()),
        "KIUB_DANOS" => Some("0".into()),
        "KIUB_CONTAIN" => Some("quizá".into()),
        _ => None,
    });
    assert_eq!(leidas.titlebar, Some(TitlebarStyle::Integrated));
    assert_eq!(leidas.transparency, Some(true));
    assert_eq!(leidas.damage, Some(false));
    assert_eq!(leidas.contain, None);
}

#[test]
fn barra_automatica_integrada_solo_con_gpu_en_automatico() {
    use GraphicsMode::{Automatic, Compatible};
    assert_eq!(
        default_titlebar(Automatic, true, false),
        TitlebarStyle::Integrated
    );
    assert_eq!(
        default_titlebar(Automatic, false, false),
        TitlebarStyle::System
    );
    assert_eq!(
        default_titlebar(Compatible, true, false),
        TitlebarStyle::System
    );
    assert_eq!(
        default_titlebar(Automatic, true, true),
        TitlebarStyle::System
    );
}

#[test]
fn la_barra_elegida_se_respeta_y_la_automatica_no_se_guarda() {
    for elegida in [TitlebarStyle::System, TitlebarStyle::Integrated] {
        let saved = Preferences {
            titlebar: elegida,
            ..Preferences::default()
        };
        assert_eq!(
            plan(&saved, AMD, Overrides::default(), false, false).titlebar,
            elegida
        );
    }
    let guardado = serde_json::to_string(&Preferences::default()).unwrap();
    assert!(!guardado.contains("bar"), "{guardado}");
    let leido: Preferences = serde_json::from_str(r#"{"mode":"automatic"}"#).unwrap();
    assert_eq!(leido.titlebar, TitlebarStyle::Auto);
}

#[test]
fn en_wayland_nvidia_nace_transparente_y_dmabuf_no_lo_apaga() {
    let dmabuf = Overrides {
        dmabuf: Some(true),
        ..Overrides::default()
    };
    let por_defecto = plan(&Preferences::default(), NVIDIA, dmabuf, false, false);
    assert!(por_defecto.transparent && por_defecto.transparency_allowed);
    assert!(transparency_by_default());
}

#[test]
fn gtk_compone_con_gles_solo_transparente_con_nvidia() {
    assert!(auto(NVIDIA).gles);
    assert!(!auto(AMD).gles);
    let saved = Preferences {
        transparency: Some(false),
        ..Preferences::default()
    };
    assert!(!plan(&saved, NVIDIA, Overrides::default(), false, false).gles);
}

fn environment(vars: &[(&str, &str)]) -> impl Fn(&str) -> Option<String> {
    let vars = vars
        .iter()
        .map(|(name, value)| ((*name).to_string(), (*value).to_string()))
        .collect::<Vec<_>>();
    move |name: &str| {
        vars.iter()
            .find(|(key, _)| key.as_str() == name)
            .map(|(_, value)| value.clone())
    }
}

#[test]
fn solo_hay_sesion_wayland_con_socket_real() {
    use std::path::Path;
    let never = |_: &Path| false;
    // XDG_SESSION_TYPE=wayland sin socket ya no basta: puede venir heredado.
    assert!(!wayland_session(
        environment(&[("XDG_SESSION_TYPE", "wayland")]),
        never
    ));
    assert!(wayland_session(
        environment(&[("WAYLAND_SOCKET", "3")]),
        never
    ));
    assert!(!wayland_session(
        environment(&[("WAYLAND_SOCKET", "  "), ("XDG_SESSION_TYPE", "wayland")]),
        never
    ));
    assert!(wayland_session(
        environment(&[
            ("WAYLAND_DISPLAY", "wayland-1"),
            ("XDG_RUNTIME_DIR", "/run/user/1000"),
        ]),
        |path| path == Path::new("/run/user/1000/wayland-1")
    ));
    assert!(!wayland_session(
        environment(&[
            ("WAYLAND_DISPLAY", "wayland-1"),
            ("XDG_RUNTIME_DIR", "/run/user/1000"),
            ("XDG_SESSION_TYPE", "wayland"),
        ]),
        |path| path == Path::new("/run/user/1000/wayland-0")
    ));
    assert!(wayland_session(
        environment(&[("WAYLAND_DISPLAY", "/tmp/socket-propio")]),
        |path| path == Path::new("/tmp/socket-propio")
    ));
    assert!(!wayland_session(
        environment(&[("WAYLAND_DISPLAY", "/tmp/socket-propio")]),
        |path| path == Path::new("/tmp/socket-propio/wayland-0")
    ));
    assert!(!wayland_session(
        environment(&[("WAYLAND_DISPLAY", "wayland-0")]),
        |_| true
    ));
    // Sin WAYLAND_DISPLAY se prueba wayland-0 dentro de XDG_RUNTIME_DIR.
    assert!(wayland_session(
        environment(&[("XDG_RUNTIME_DIR", "/run/user/1000")]),
        |path| path == Path::new("/run/user/1000/wayland-0")
    ));
    assert!(!wayland_session(
        environment(&[("XDG_RUNTIME_DIR", "/run/user/1000")]),
        never
    ));
    assert!(!wayland_session(environment(&[("DISPLAY", ":0")]), never));
    assert!(!wayland_session(
        environment(&[("WAYLAND_DISPLAY", ""), ("XDG_SESSION_TYPE", "x11"),]),
        never
    ));
    assert!(!wayland_session(environment(&[]), never));
    assert!(WAYLAND_REQUIRED.contains("Wayland") && WAYLAND_REQUIRED.contains("X11"));
}
