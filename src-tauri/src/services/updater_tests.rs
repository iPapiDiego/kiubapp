//! Pruebas del actualizador: versiones, errores, token y URLs.
use super::network::{check_url, validate_manifest_url, NetworkConfig};
use super::plugin::is_no_space;
use super::restart::startup_check_due;
use super::store::read_preferences;
use super::test_server::*;
use super::*;
use serde_json::json;
use std::{
    fs,
    sync::{Arc, Mutex},
};

#[test]
fn nueva_version_y_cabeceras_en_ambas_peticiones() {
    tauri::async_runtime::block_on(async {
        let manifest = json!({
            "version": "0.2.0",
            "notes": "Notas de la versión\ncon texto plano",
            "pub_date": "2026-01-02T03:04:05Z",
            "platforms": {
                (TARGET): {
                    "url": format!("http://api.github.invalid{REPO_PATH}/releases/assets/202"),
                    "signature": "c2ln"
                }
            }
        });
        let server = TestServer::start(github_router(
            release_json("0.2.0", "Notas del release", 101),
            Some(manifest),
            200,
        ));
        let store = MemoryStore::with(Some(TEST_TOKEN));
        let (service, path) = local_service(
            &server.base(),
            store,
            "0.1.0",
            TARGET,
            InstallKind::MacosApp,
        );
        let status = service.check(false).await;
        assert_eq!(status.phase, UpdaterPhase::Available);
        let update = status.update.expect("update info");
        assert_eq!(update.version, "0.2.0");
        assert_eq!(update.notes, "Notas de la versión\ncon texto plano");
        assert!(status.has_token && status.configured);
        assert!(status.last_checked_at.is_some());
        let requests = server.requests();
        let release = requests
            .iter()
            .find(|request| request.path.ends_with("/releases/latest"))
            .expect("release request");
        assert_eq!(
            release.headers.get("authorization").map(String::as_str),
            Some(format!("Bearer {TEST_TOKEN}").as_str())
        );
        assert_eq!(
            release.headers.get("accept").map(String::as_str),
            Some("application/vnd.github+json")
        );
        let manifest_request = requests
            .iter()
            .find(|request| request.path.ends_with("/releases/assets/101"))
            .expect("latest.json request");
        assert_eq!(
            manifest_request.headers.get("accept").map(String::as_str),
            Some("application/octet-stream")
        );
        assert_eq!(
            manifest_request
                .headers
                .get("authorization")
                .map(String::as_str),
            Some(format!("Bearer {TEST_TOKEN}").as_str())
        );
        let prefs = fs::read_to_string(&path).expect("prefs written");
        assert!(!prefs.contains(TEST_TOKEN));
        let stored = read_preferences(&path);
        assert!(stored.check_on_startup);
        assert!(stored.last_checked_at.is_some());
        let _ = fs::remove_dir_all(path.parent().expect("parent"));
    });
}

#[test]
fn version_igual_o_anterior_no_ofrece_actualizacion() {
    tauri::async_runtime::block_on(async {
        for current in ["0.2.0", "0.3.0"] {
            let manifest = json!({
                "version": "0.2.0",
                "notes": "Notas",
                "platforms": {
                    (TARGET): {"url": "https://api.github.com/repos/iPapiDiego/whatsapp-app/releases/assets/202", "signature": "c2ln"}
                }
            });
            let server = TestServer::start(github_router(
                release_json("0.2.0", "Notas", 101),
                Some(manifest),
                200,
            ));
            let (service, path) = local_service(
                &server.base(),
                MemoryStore::with(Some(TEST_TOKEN)),
                current,
                TARGET,
                InstallKind::MacosApp,
            );
            let status = service.check(false).await;
            assert_eq!(
                status.phase,
                UpdaterPhase::UpToDate,
                "current {current}: {:?}",
                status.error
            );
            assert!(status.update.is_none());
            let _ = fs::remove_dir_all(path.parent().expect("parent"));
        }
    });
}

#[test]
fn sin_token_consulta_la_api_sin_authorization() {
    tauri::async_runtime::block_on(async {
        let manifest = json!({
            "version": "0.2.0",
            "platforms": {
                (TARGET): {"url": "http://x.invalid/repos/iPapiDiego/whatsapp-app/releases/assets/202", "signature": "c2ln"}
            }
        });
        let public = TestServer::start(github_router(
            release_json("0.2.0", "Notas", 101),
            Some(manifest),
            200,
        ));
        let private = TestServer::start(Arc::new(|_, _| TestResponse::status(404)));
        for (server, phase, code) in [
            (&public, UpdaterPhase::Available, None),
            (&private, UpdaterPhase::Error, Some("updater_no_token")),
        ] {
            let (service, path) = local_service(
                &server.base(),
                MemoryStore::with(None),
                "0.1.0",
                TARGET,
                InstallKind::MacosApp,
            );
            let status = service.check(false).await;
            assert_eq!(status.phase, phase);
            assert_eq!(status.error.as_ref().map(|error| error.code.as_str()), code);
            assert!(!status.has_token);
            let requests = server.requests();
            assert!(!requests.is_empty());
            assert!(requests
                .iter()
                .all(|request| !request.headers.contains_key("authorization")));
            let _ = fs::remove_dir_all(path.parent().expect("parent"));
        }
    });
}

#[test]
fn errores_401_y_404_no_filtran_el_token() {
    tauri::async_runtime::block_on(async {
        for (status_code, expected) in [(401, "updater_unauthorized"), (404, "updater_not_found")] {
            let server = TestServer::start(Arc::new(move |_, _| TestResponse::status(status_code)));
            let store = MemoryStore::with(Some(TEST_TOKEN));
            let (service, path) = local_service(
                &server.base(),
                store.clone(),
                "0.1.0",
                TARGET,
                InstallKind::MacosApp,
            );
            let status = service.check(false).await;
            let error = status.error.as_ref().expect("error info");
            assert_eq!(error.code, expected);
            assert!(!error.message.contains("SUPERSECRET"));
            let serialized = serde_json::to_string(&status).expect("status json");
            assert!(!serialized.contains(TEST_TOKEN));
            assert!(!serialized.contains("SUPERSECRET"));
            let token = SecretToken::parse(TEST_TOKEN).expect("valid token");
            assert!(!format!("{token:?}").contains("SUPERSECRET"));
            let prefs = read_preferences(&path);
            assert!(!format!("{prefs:?}").contains(TEST_TOKEN));
            assert_eq!(store.snapshot().as_deref(), Some(TEST_TOKEN));
            let _ = fs::remove_dir_all(path.parent().expect("parent"));
        }
    });
}

#[test]
fn validacion_de_token_contra_github() {
    tauri::async_runtime::block_on(async {
        let ok_server = TestServer::start(Arc::new(|request, _| {
            if request.path == REPO_PATH {
                TestResponse::json(200, json!({"id": 1}))
            } else {
                TestResponse::status(404)
            }
        }));
        let store = MemoryStore::with(None);
        let (service, path) = local_service(
            &ok_server.base(),
            store.clone(),
            "0.1.0",
            TARGET,
            InstallKind::MacosApp,
        );
        let status = service.save_token("not-a-token").await;
        assert_eq!(status.unwrap_err().to_string(), "updater_token_invalid");
        assert!(ok_server.requests().is_empty());
        let status = service
            .save_token(TEST_TOKEN)
            .await
            .expect("save valid token");
        assert!(status.has_token);
        assert_eq!(store.snapshot().as_deref(), Some(TEST_TOKEN));
        let stored = service.clear_token().expect("clear token");
        assert!(!stored.has_token);
        assert!(store.snapshot().is_none());
        for (code, expected) in [(401, "updater_unauthorized"), (404, "updater_unauthorized")] {
            let server = TestServer::start(Arc::new(move |_, _| TestResponse::status(code)));
            let bad_store = MemoryStore::with(None);
            let (bad_service, bad_path) = local_service(
                &server.base(),
                bad_store.clone(),
                "0.1.0",
                TARGET,
                InstallKind::MacosApp,
            );
            let error = bad_service
                .save_token(TEST_TOKEN)
                .await
                .expect_err("reject token");
            assert_eq!(error.to_string(), expected);
            assert!(bad_store.snapshot().is_none());
            let _ = fs::remove_dir_all(bad_path.parent().expect("parent"));
        }
        let _ = fs::remove_dir_all(path.parent().expect("parent"));
    });
}

#[test]
fn firma_ausente_en_el_manifest_es_invalida() {
    tauri::async_runtime::block_on(async {
        let manifest = json!({
            "version": "0.2.0",
            "notes": "Notas",
            "platforms": {
                (TARGET): {"url": "https://api.github.com/repos/iPapiDiego/whatsapp-app/releases/assets/202", "signature": ""}
            }
        });
        let server = TestServer::start(github_router(
            release_json("0.2.0", "Notas", 101),
            Some(manifest),
            200,
        ));
        let (service, path) = local_service(
            &server.base(),
            MemoryStore::with(Some(TEST_TOKEN)),
            "0.1.0",
            TARGET,
            InstallKind::MacosApp,
        );
        let status = service.check(false).await;
        assert_eq!(
            status.error.as_ref().map(|error| error.code.as_str()),
            Some("updater_invalid_signature")
        );
        let _ = fs::remove_dir_all(path.parent().expect("parent"));
    });
}

#[test]
fn redireccion_no_reenvia_authorization_en_check() {
    tauri::async_runtime::block_on(async {
        let origin_base = Arc::new(Mutex::new(String::new()));
        let manifest_origin = Arc::clone(&origin_base);
        let final_server = TestServer::start(Arc::new(move |request, _| {
            if request.path == "/final/latest.json" {
                let base = manifest_origin.lock().expect("origin base").clone();
                return TestResponse::json(200, manifest_json(&base, "0.2.0", "c2ln", 202, TARGET));
            }
            TestResponse::status(404)
        }));
        let final_url = format!("{}/final/latest.json", final_server.base());
        let origin = TestServer::start(Arc::new(move |request, _| {
            if request.path == format!("{REPO_PATH}/releases/latest") {
                return TestResponse::json(200, release_json("0.2.0", "Notas", 101));
            }
            if request.path == format!("{REPO_PATH}/releases/assets/101") {
                return TestResponse::redirect(final_url.clone());
            }
            TestResponse::status(404)
        }));
        *origin_base.lock().expect("origin base") = origin.base();
        let (service, path) = local_service(
            &origin.base(),
            MemoryStore::with(Some(TEST_TOKEN)),
            "0.1.0",
            TARGET,
            InstallKind::MacosApp,
        );
        let status = service.check(false).await;
        assert_eq!(status.phase, UpdaterPhase::Available);
        let final_requests = final_server.requests();
        let forwarded = final_requests
            .iter()
            .find(|request| request.path == "/final/latest.json")
            .expect("redirected request");
        assert!(!forwarded.headers.contains_key("authorization"));
        assert_eq!(
            forwarded.headers.get("accept").map(String::as_str),
            Some("application/octet-stream")
        );
        let origin_requests = origin.requests();
        assert!(origin_requests
            .iter()
            .find(|request| request.path.ends_with("/releases/assets/101"))
            .is_some_and(|request| request.headers.contains_key("authorization")));
        let _ = fs::remove_dir_all(path.parent().expect("parent"));
    });
}

#[test]
fn solo_https_y_dominios_github_necesarios() {
    let github = NetworkConfig::github();
    for allowed in [
        "https://api.github.com/repos/iPapiDiego/whatsapp-app/releases/latest",
        "https://release-assets.githubusercontent.com/file",
        "https://objects.githubusercontent.com/file",
    ] {
        let url = reqwest::Url::parse(allowed).expect("url");
        assert!(check_url(&url, &github).is_ok(), "{allowed}");
    }
    for rejected in [
        "http://api.github.com/repos/iPapiDiego/whatsapp-app/releases/latest",
        "https://evil.example/release",
        "https://api.github.com.evil.example/release",
        "https://user:pass@api.github.com/release",
    ] {
        let url = reqwest::Url::parse(rejected).expect("url");
        assert!(check_url(&url, &github).is_err(), "{rejected}");
    }
    assert!(validate_manifest_url(
        "https://api.github.com/repos/iPapiDiego/whatsapp-app/releases/assets/123",
        &github
    )
    .is_ok());
    assert!(validate_manifest_url("https://evil.example/releases/assets/123", &github).is_err());
    assert!(validate_manifest_url(
        "https://api.github.com/repos/other/repo/releases/assets/123",
        &github
    )
    .is_err());
    let local = local_net("http://127.0.0.1:1234");
    assert!(validate_manifest_url(
        "http://127.0.0.1:1234/repos/iPapiDiego/whatsapp-app/releases/assets/1",
        &local
    )
    .is_ok());
}

#[test]
fn inicio_diario_y_espacio_en_disco() {
    let now = 100_000_000u64;
    assert!(due_for_startup_check(true, None, now));
    assert!(!due_for_startup_check(false, None, now));
    assert!(!due_for_startup_check(true, Some(now - 1000), now));
    assert!(due_for_startup_check(
        true,
        Some(now - CHECK_INTERVAL_MS),
        now
    ));
    assert!(validate_token_format(
        "ghp_1234567890123456789012345678901234567890"
    ));
    assert!(!valid_token("ghp_corto"));
    assert!(!valid_token(&format!("ghp_{}", "a".repeat(300))));
    assert!(!valid_token("github_pat_con espacio_1234567890"));
    assert!(!valid_token("token_inventado_1234567890"));
    assert!(is_no_space(&std::io::Error::from_raw_os_error(28)));
    assert!(!is_no_space(&std::io::Error::other("otro error")));
    assert_eq!(detect_install_kind(), InstallKind::Development);
}
fn validate_token_format(token: &str) -> bool {
    valid_token(token)
}

#[test]
fn buscar_al_iniciar_activo_por_defecto_y_persiste() {
    let path = temp_path("prefs");
    let service = UpdaterService::with_parts(
        path.clone(),
        Box::new(MemoryStore::with(Some(TEST_TOKEN))),
        "cHViblic",
        "0.1.0",
        TARGET,
        InstallKind::MacosApp,
        local_net("http://127.0.0.1:1"),
    );
    let initial = service.status().expect("status");
    assert!(initial.check_on_startup);
    assert!(startup_check_due(&initial, 10_000));
    let mut ready = initial.clone();
    ready.phase = UpdaterPhase::Ready;
    assert!(!startup_check_due(&ready, 10_000));
    ready.phase = UpdaterPhase::Restarting;
    assert!(!startup_check_due(&ready, 10_000));
    let disabled = service.set_check_on_startup(false).expect("toggle");
    assert!(!disabled.check_on_startup);
    assert!(!startup_check_due(&disabled, 10_000));
    assert!(!read_preferences(&path).check_on_startup);
    let reloaded = UpdaterService::with_parts(
        path.clone(),
        Box::new(MemoryStore::with(None)),
        "cHVibGlj",
        "0.1.0",
        TARGET,
        InstallKind::MacosApp,
        local_net("http://127.0.0.1:1"),
    );
    assert!(!reloaded.status().expect("reloaded").check_on_startup);
    let _ = fs::remove_dir_all(path.parent().expect("parent"));
}
