//! C7: se guarda exactamente el texto enseñado y los identificadores caducan.

use super::*;
use crate::services::failure_report::{FailureLog, FailureReport, RawFailure, ReportFacts};
use std::fs;

fn facts_with(log: &FailureLog) -> ReportFacts {
    ReportFacts {
        version: "2.0.0".into(),
        os: "linux".into(),
        arch: "aarch64".into(),
        theme: "dark".into(),
        desktop: "gnome".into(),
        storage: "ready".into(),
        connection: "connected".into(),
        failures: log.entries_raw(),
    }
}

fn temp_path() -> std::path::PathBuf {
    std::env::temp_dir().join(format!("kiub-informe-{}.txt", uuid::Uuid::new_v4()))
}

#[test]
fn se_guarda_exactamente_el_texto_ensenado_aunque_llegue_otro_fallo() {
    let log = FailureLog::new();
    log.record_at("updater_offline", 0);
    let shown = FailureReport::from_facts(&facts_with(&log));
    let store = ReportStore::new();
    let report = store.store(shown.text.clone());
    assert!(!report.id.is_empty());
    assert_eq!(report.text, shown.text);

    // Mientras el diálogo sigue abierto entra otro fallo y cambiaría un informe nuevo.
    log.record_at("bridge_timeout", 3600);
    let regenerated = FailureReport::from_facts(&facts_with(&log));
    assert_ne!(regenerated.text, report.text);
    assert!(regenerated.text.contains("bridge_timeout"));

    let path = temp_path();
    store.save_to(&report.id, &path).expect("save shown report");
    let saved = fs::read_to_string(&path).expect("read saved report");
    assert_eq!(saved, format!("{}\n", report.text));
    assert_eq!(saved.trim_end(), report.text);
    assert!(!saved.contains("bridge_timeout"));
    let _ = fs::remove_file(path);
}

#[test]
fn identificador_desconocido_o_antiguo_no_escribe_nada() {
    let store = ReportStore::new();
    let old = store.store("texto antiguo".into());
    let current = store.store("texto nuevo".into());
    let path = temp_path();

    assert_eq!(store.text_for(&old.id), None);
    assert_eq!(
        store.save_to(&old.id, &path),
        Err(ReportStoreError::Missing)
    );
    assert!(!path.exists());
    assert_eq!(
        store.save_to("identificador-inventado", &path),
        Err(ReportStoreError::Missing)
    );
    assert!(!path.exists());

    assert_eq!(store.text_for(&current.id).as_deref(), Some("texto nuevo"));
    assert!(store.forget(&current.id));
    assert_eq!(store.text_for(&current.id), None);
    assert_eq!(
        store.save_to(&current.id, &path),
        Err(ReportStoreError::Missing)
    );
    assert!(!path.exists());
    assert!(!store.forget(&current.id));
}

#[test]
fn al_olvidar_o_bloquear_no_queda_ningun_informe_vigente() {
    let store = ReportStore::new();
    let first = store.store("primero".into());
    store.clear();
    assert_eq!(store.text_for(&first.id), None);
    let second = store.store("segundo".into());
    store.forget(&second.id);
    let path = temp_path();
    assert_eq!(
        store.save_to(&second.id, &path),
        Err(ReportStoreError::Missing)
    );
    assert!(!path.exists());
    // El bloqueo de la app llama al olvido global.
    assert!(include_str!("../lib.rs").contains("forget_last_report();"));
    assert!(include_str!("../commands/failure_report.rs").contains("forget_failure_report"));
}

#[test]
fn los_fallos_de_la_lista_siguen_siendo_solo_codigos_estaticos() {
    let facts = ReportFacts {
        version: "2.0.0".into(),
        failures: vec![RawFailure {
            code: "no_space".into(),
            hour: "2026-12-29T23:00Z".into(),
        }],
        ..ReportFacts::default()
    };
    let report = FailureReport::from_facts(&facts);
    assert!(report.text.contains("no_space"));
    assert!(!report.text.contains("bridge_timeout"));
}
