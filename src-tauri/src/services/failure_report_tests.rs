//! C7: el informe de fallos solo contiene listas cerradas y nunca datos privados.

use super::*;
use std::fs;

const SECRETS: [&str; 7] = [
    "Ana Pérez",
    "+34 600 123 456",
    "1234567890@s.whatsapp.net",
    "/Users/diego/Archivos privados",
    "mensaje privado: hola",
    "192.168.1.20",
    "ghp_tokenSecreto123",
];

fn dirty_facts() -> ReportFacts {
    let secrets = SECRETS
        .iter()
        .map(|secret| RawFailure {
            code: (*secret).into(),
            hour: (*secret).into(),
        })
        .collect();
    ReportFacts {
        version: SECRETS[0].into(),
        os: SECRETS[1].into(),
        arch: SECRETS[2].into(),
        theme: SECRETS[3].into(),
        desktop: SECRETS[4].into(),
        storage: SECRETS[5].into(),
        connection: SECRETS[6].into(),
        failures: secrets,
    }
}

#[test]
fn el_informe_no_filtra_nombres_numeros_jids_rutas_ni_mensajes() {
    let report = FailureReport::from_facts(&dirty_facts());
    for secret in SECRETS {
        assert!(!report.text.contains(secret), "se filtró {secret}");
    }
    assert!(!report.text.contains('@'));
    assert!(!report.text.contains("/Users/"));
    assert!(!report.text.contains("600"));
    assert!(!report.text.contains("1234567890"));
    assert!(report.text.contains("unknown"));
    assert!(report.text.contains("other"));
    assert!(report.text.contains("hora-desconocida"));
    // Los fallos sucios se reducen al código estático permitido y se agrupan.
    assert!(
        report
            .text
            .contains("- other × 7, entre hora-desconocida y hora-desconocida"),
        "{}",
        report.text
    );
}

#[test]
fn el_informe_valido_usa_solo_codigos_y_formato_cerrados() {
    let facts = ReportFacts {
        version: "2.0.0".into(),
        os: "linux".into(),
        arch: "aarch64".into(),
        theme: "cristal-oscuro".into(),
        desktop: "gnome".into(),
        storage: "ready".into(),
        connection: "connected".into(),
        failures: vec![
            RawFailure {
                code: "updater_offline".into(),
                hour: "2026-12-29T23:00Z".into(),
            },
            RawFailure {
                code: "no_space".into(),
                hour: "2026-12-29T22:00Z".into(),
            },
        ],
    };
    let report = FailureReport::from_facts(&facts);
    for line in [
        "Versión: 2.0.0",
        "Sistema: linux",
        "Arquitectura: aarch64",
        "Tema: cristal-oscuro",
        "Escritorio: gnome",
        "Almacén: ready",
        "Conexión: connected",
        "- 2026-12-29T23:00Z · updater_offline",
        "- 2026-12-29T22:00Z · no_space",
    ] {
        assert!(report.text.contains(line), "falta {line}");
    }
}

#[test]
fn el_tope_de_fallos_en_memoria_es_50() {
    let log = FailureLog::new();
    let codes = ["updater_offline", "bridge_timeout", "no_space", "other"];
    for index in 0..60u64 {
        log.record_at(codes[(index % 4) as usize], index * 3600);
    }
    assert_eq!(log.len(), 4);
    // Una repetición se cuenta, no se expande en líneas que desplacen a otros códigos.
    let facts = ReportFacts {
        version: "2.0.0".into(),
        os: "macos".into(),
        arch: "x86_64".into(),
        theme: "light".into(),
        desktop: "macos".into(),
        storage: "ready".into(),
        connection: "starting".into(),
        failures: log.entries_raw(),
    };
    let report = FailureReport::from_facts(&facts);
    assert_eq!(report.text.matches("- ").count(), 4);
    assert!(report.text.contains("updater_offline × 15"));
    assert!(report.text.contains("bridge_timeout × 15"));
    // El generador admite como mucho 50 grupos distintos, no 50 repeticiones.
    let mut many = Vec::new();
    for _ in 0..60 {
        many.push(RawFailure {
            code: "no_space".into(),
            hour: "2026-12-29T23:00Z".into(),
        });
    }
    for index in 0..60 {
        many.push(RawFailure {
            code: if index % 2 == 0 { "busy" } else { "conflict" }.into(),
            hour: "2026-12-29T22:00Z".into(),
        });
    }
    let facts = ReportFacts {
        failures: many,
        ..ReportFacts::default()
    };
    let report = FailureReport::from_facts(&facts);
    assert_eq!(report.text.matches("- ").count(), 3);
    assert!(report.text.contains("no_space × 60"));
    assert!(report.text.contains("busy × 30"));
    assert!(report.text.contains("conflict × 30"));
}

#[test]
fn los_repetidos_se_agrupan_y_no_expulsan_a_los_demas() {
    let log = FailureLog::new();
    log.record_at("no_space", 0);
    for hour in 0..48u64 {
        log.record_at("bridge_unavailable", hour * 3600);
    }
    log.record_at("updater_offline", 50 * 3600);
    log.record_bridge_at("send_text", 51 * 3600);
    log.record_bridge_at("send_text", 52 * 3600);
    let facts = ReportFacts {
        version: "2.0.0".into(),
        os: "macos".into(),
        arch: "aarch64".into(),
        theme: "light".into(),
        desktop: "macos".into(),
        storage: "ready".into(),
        connection: "connected".into(),
        failures: log.entries_raw(),
    };
    let report = FailureReport::from_facts(&facts);
    for expected in [
        "no_space",
        "updater_offline",
        "bridge_unavailable × 48, entre 1970-01-01T00:00Z y 1970-01-02T23:00Z",
        "bridge_rejected × 2, entre 1970-01-03T03:00Z y 1970-01-03T04:00Z · orden: send_text",
    ] {
        assert!(
            report.text.contains(expected),
            "falta {expected}: {}",
            report.text
        );
    }
    assert_eq!(report.text.matches("bridge_unavailable").count(), 1);
}

#[test]
fn las_ordenes_rechazadas_solo_muestran_nombres_de_la_lista_cerrada() {
    let log = FailureLog::new();
    log.record_bridge_at("chat_avatar", 0);
    log.record_bridge_at("send_text /Users/diego/secreto", 3600);
    let facts = ReportFacts {
        failures: log.entries_raw(),
        ..ReportFacts::default()
    };
    let report = FailureReport::from_facts(&facts);
    assert!(report.text.contains("· orden: chat_avatar"));
    assert!(!report.text.contains("/Users/"));
    assert!(!report.text.contains("secreto"));
    // Un código compuesto inventado tampoco se cuela como orden.
    let facts = ReportFacts {
        failures: vec![RawFailure {
            code: "bridge_rejected:inventada".into(),
            hour: "2026-12-29T23:00Z".into(),
        }],
        ..ReportFacts::default()
    };
    let report = FailureReport::from_facts(&facts);
    assert!(!report.text.contains("inventada"));
    assert!(!report.text.contains("bridge_rejected"));
    assert!(report.text.contains("other"));
}

#[test]
fn los_codigos_desconocidos_y_los_validos_se_clasifican_contra_la_enumeracion() {
    let log = FailureLog::new();
    log.record_at("updater_offline", 0);
    log.record_at("nombre inventado /etc/passwd", 0);
    log.record_at("no_space", 0);
    let entries = log.entries_raw();
    assert_eq!(entries[0].code, "updater_offline");
    assert_eq!(entries[1].code, "other");
    assert_eq!(entries[2].code, "no_space");
    assert_eq!(
        FailureCode::from_interface("bridge_timeout"),
        FailureCode::BridgeTimeout
    );
    assert_eq!(
        FailureCode::from_interface("bridge_timeout "),
        FailureCode::Other
    );
    assert_eq!(
        FailureCode::from_interface("cualquier cosa"),
        FailureCode::Other
    );
}

#[test]
fn la_hora_es_utc_y_la_escritura_es_0600() {
    assert_eq!(utc_hour(0), "1970-01-01T00:00Z");
    assert_eq!(utc_hour(60), "1970-01-01T00:00Z");
    assert_eq!(utc_hour(3700), "1970-01-01T01:00Z");
    let path = std::env::temp_dir().join(format!("kiub-informe-{}.txt", uuid::Uuid::new_v4()));
    let text = "KiubApp · Informe de fallos\nVersión: 2.0.0";
    write_private_report(&path, text).expect("write report");
    assert_eq!(
        fs::read_to_string(&path).expect("read"),
        format!("{text}\n")
    );
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(
            fs::metadata(&path).unwrap().permissions().mode() & 0o777,
            0o600
        );
    }
    let _ = fs::remove_file(path);
}

#[test]
fn un_saludo_cualquiera_no_cuela_como_version() {
    assert!(valid_version("2.0.0"));
    assert!(valid_version("2.0.0-beta.1+local"));
    assert!(!valid_version("Ana"));
    assert!(!valid_version("1.0;rm -rf /"));
    assert!(!valid_version("1234567890"));
    assert!(!valid_version(&"1".repeat(40)));
}
