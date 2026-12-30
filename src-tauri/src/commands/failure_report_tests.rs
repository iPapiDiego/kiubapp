//! Pruebas de acceso del informe de fallos: solo desbloqueada y ventana principal.

use super::*;

#[test]
fn con_la_app_bloqueada_o_fuera_de_la_ventana_principal_se_deniega() {
    assert!(ensure_access(true, true).is_err());
    assert!(ensure_access(false, false).is_err());
    assert!(ensure_access(true, false).is_err());
    assert!(ensure_access(false, true).is_ok());
}

#[test]
fn la_app_bloqueada_no_permite_leer_ni_guardar_el_informe() {
    assert!(ensure_access(true, true).is_err());
    assert_eq!(
        unknown_report().to_string(),
        "Entrada inválida: El informe de fallos ya no está disponible"
    );
    assert!(include_str!("failure_report.rs").contains("last_report()"));
    assert!(include_str!("failure_report.rs").contains("save_to(&id, &path)"));
}
