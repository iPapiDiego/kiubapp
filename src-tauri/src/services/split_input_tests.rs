//! Paso 4 de 3e: conversión de la posición del arrastre y reglas de panel.
//! Va como módulo de pruebas de `src-tauri/src/services/split_input.rs`:
//! `#[cfg(test)] #[path = "split_input_tests.rs"] mod tests;`
use super::*;

/// En macOS (NSView) y WebKitGTK wry entrega puntos lógicos aunque el tipo diga
/// `PhysicalPosition`: la escala de la pantalla no debe tocar el valor.
#[test]
fn logical_position_ignores_screen_scale() {
    for scale in [1.0, 1.25, 2.0] {
        assert_eq!(
            css_point(900.0, 300.0, scale, PointUnits::Logical),
            Some((900.0, 300.0))
        );
    }
}

#[test]
fn physical_position_is_divided_by_screen_scale() {
    assert_eq!(
        css_point(1800.0, 600.0, 2.0, PointUnits::Physical),
        Some((900.0, 300.0))
    );
    assert_eq!(
        css_point(1125.0, 375.0, 1.25, PointUnits::Physical),
        Some((900.0, 300.0))
    );
}

#[test]
fn invalid_position_or_scale_gives_nothing() {
    assert_eq!(css_point(f64::NAN, 0.0, 1.0, PointUnits::Logical), None);
    assert_eq!(
        css_point(0.0, f64::INFINITY, 1.0, PointUnits::Logical),
        None
    );
    for scale in [0.0, -1.0, f64::NAN] {
        assert_eq!(css_point(10.0, 10.0, scale, PointUnits::Physical), None);
    }
}

#[test]
fn drop_never_joins_the_batch_of_the_other_chat() {
    assert!(!accepts_drop(Some("a"), 1, Some("b")));
    assert!(accepts_drop(Some("a"), 1, Some("a")));
    assert!(accepts_drop(Some("b"), 0, Some("b")));
    assert!(!accepts_drop(None, 0, None));
}

#[test]
fn recording_survives_only_while_its_panel_exists() {
    assert!(keeps_voice("a", Some("a"), None));
    assert!(keeps_voice("a", Some("b"), Some("a")));
    assert!(!keeps_voice("a", Some("b"), None));
    assert!(!keeps_voice("a", Some("b"), Some("c")));
    assert!(!keeps_voice("a", None, None));
}
