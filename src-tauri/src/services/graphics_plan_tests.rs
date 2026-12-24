use super::*;

const AMD: Hardware = Hardware {
    nvidia_proprietary: false,
    software: false,
    wayland: true,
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
fn por_defecto_barra_del_sistema() {
    assert_eq!(auto(AMD).titlebar, TitlebarStyle::System);
    assert!(auto(AMD).transparent && auto(AMD).damage);
}

#[test]
fn con_nvidia_la_transparencia_nace_apagada_y_se_puede_encender() {
    let apagada = auto(NVIDIA);
    assert!(!apagada.transparent && apagada.transparency_allowed);
    let saved = Preferences {
        transparency: Some(true),
        ..Preferences::default()
    };
    let encendida = plan(&saved, NVIDIA, Overrides::default(), false, false);
    assert!(encendida.transparent && !encendida.damage);
}

#[test]
fn sin_dmabuf_nunca_hay_transparencia() {
    let x11 = Hardware {
        wayland: false,
        ..NVIDIA
    };
    let saved = Preferences {
        transparency: Some(true),
        ..Preferences::default()
    };
    let resultado = plan(&saved, x11, Overrides::default(), false, false);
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
