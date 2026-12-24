//! «Fluidez alta» (Linux, experimental): cuándo se activa. Decisión pura y probada; la señal
//! de vblank vive en `platform::linux_vblank` y el ritmo de GTK en `platform::linux_pacing`.

/// Primera versión de WebKitGTK cuyo reloj de reserva va al ritmo del monitor (bug 199376).
pub const VBLANK_FIXED: (u32, u32, u32) = (2, 55, 2);
/// Ritmo que se emula como mucho: con 240 la ventana maximizada en 4K no gana nada y gasta
/// más. `KIUB_FLUIDEZ_HZ` lo cambia para compararlo.
pub const MAX_HZ: u32 = 120;

#[derive(Debug, Clone, Copy)]
pub struct Conditions {
    /// El ajuste, o `KIUB_FLUIDEZ`.
    pub enabled: bool,
    pub wayland: bool,
    pub nvidia: bool,
    pub safe_mode: bool,
    /// La llamada real a `drmWaitVBlank` responde «no soportado».
    pub vblank_unsupported: bool,
    pub webkit: (u32, u32, u32),
}

/// Todas a la vez; si falta una, la app no cambia en nada.
pub fn active(c: Conditions) -> bool {
    c.enabled
        && c.wayland
        && c.nvidia
        && !c.safe_mode
        && c.vblank_unsupported
        && c.webkit < VBLANK_FIXED
}

/// Lo pedido en este arranque: `KIUB_FLUIDEZ=0/1` manda sobre el ajuste guardado.
pub fn requested(variable: Option<&str>, saved: bool) -> bool {
    match variable {
        Some("1") => true,
        Some("0") => false,
        _ => saved,
    }
}

/// El vigía vio un arranque fallido (`auto`): el ajuste guardado se apaga.
pub fn turns_off(safe_reason: &str, saved: bool) -> bool {
    saved && safe_reason == "auto"
}

/// Ritmo para un monitor de `monitor_hz`; `None` si no hay nada que ganar sobre 60.
pub fn pace(monitor_hz: u32, wanted: Option<u32>) -> Option<u32> {
    let limit = wanted.filter(|hz| *hz > 75).unwrap_or(MAX_HZ);
    (monitor_hz > 75).then(|| monitor_hz.min(limit))
}

#[cfg(test)]
mod tests {
    use super::*;

    const ALL: Conditions = Conditions {
        enabled: true,
        wayland: true,
        nvidia: true,
        safe_mode: false,
        vblank_unsupported: true,
        webkit: (2, 54, 6),
    };

    #[test]
    fn solo_con_todas_las_condiciones() {
        assert!(active(ALL));
        let missing = [
            Conditions {
                enabled: false,
                ..ALL
            },
            Conditions {
                wayland: false,
                ..ALL
            },
            Conditions {
                nvidia: false,
                ..ALL
            },
            Conditions {
                safe_mode: true,
                ..ALL
            },
            Conditions {
                vblank_unsupported: false,
                ..ALL
            },
            Conditions {
                webkit: VBLANK_FIXED,
                ..ALL
            },
        ];
        assert!(missing.into_iter().all(|c| !active(c)));
    }

    #[test]
    fn el_ritmo_no_pasa_del_monitor_ni_del_tope() {
        assert_eq!(pace(60, None), None);
        assert_eq!(pace(0, Some(240)), None);
        assert_eq!(pace(100, None), Some(100));
        assert_eq!(pace(240, None), Some(MAX_HZ));
        assert_eq!(pace(240, Some(240)), Some(240));
        assert_eq!(pace(144, Some(30)), Some(MAX_HZ));
    }

    #[test]
    fn la_variable_manda_sobre_el_ajuste() {
        assert!(requested(Some("1"), false));
        assert!(!requested(Some("0"), true));
        assert!(requested(None, true) && !requested(Some("x"), false));
    }

    #[test]
    fn un_arranque_fallido_apaga_el_ajuste() {
        assert!(turns_off("auto", true));
        assert!(!turns_off("manual", true) && !turns_off("", true) && !turns_off("auto", false));
    }

    #[test]
    fn nace_apagada_y_no_se_escribe_si_nadie_la_toca() {
        use crate::services::graphics::Preferences;
        let saved = Preferences::default();
        assert!(!saved.fluid);
        assert!(!serde_json::to_string(&saved).is_ok_and(|json| json.contains("fluid")));
    }
}
