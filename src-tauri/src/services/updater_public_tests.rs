//! Repositorio público sin permiso, privado, límite de peticiones y permiso caducado.
use super::auto::AutoOutcome;
use super::auto_tests::{
    fake_binary, mock_app, Fixture, FAKE_ARCHIVE, TEST_ONLY_PUBKEY, TEST_ONLY_SIGNATURE,
};
use super::network::rate_limit_wait;
use super::store::TokenStore;
use super::test_server::*;
use super::*;
use std::{fs, sync::Arc, time::Duration};

const DAY: Duration = Duration::from_secs(24 * 60 * 60);
const HOUR: u64 = 60 * 60 * 1000;
const BAD_SIGNATURE: &str = "bm90LWEtbWluaXNpZ24tc2lnbmF0dXJl";

/// Repositorio público: responde igual con o sin permiso, salvo que `reject`
/// diga qué devolver a las peticiones que lo lleven.
fn repo(signature: &'static str, reject: Option<u16>) -> TestServer {
    let target = tauri_plugin_updater::target().expect("target");
    TestServer::start(Arc::new(move |request, base| {
        if let (Some(status), true) = (reject, request.headers.contains_key("authorization")) {
            return TestResponse::status(status);
        }
        if request.path == format!("{REPO_PATH}/releases/latest") {
            TestResponse::json(200, release_json("9.9.9", "Notas", 101))
        } else if request.path == format!("{REPO_PATH}/releases/assets/101") {
            TestResponse::json(200, manifest_json(base, "9.9.9", signature, 202, &target))
        } else if request.path == format!("{REPO_PATH}/releases/assets/202") {
            TestResponse::raw(FAKE_ARCHIVE)
        } else {
            TestResponse::status(404)
        }
    }))
}

fn always(status: u16, headers: Vec<(&'static str, String)>) -> TestServer {
    TestServer::start(Arc::new(move |_, _| {
        let mut response = TestResponse::status(status);
        response.headers = headers
            .iter()
            .map(|(n, v)| (n.to_string(), v.clone()))
            .collect();
        response
    }))
}

fn without_token(base: &str) -> Fixture {
    Fixture::with_store(base, MemoryStore::with(None))
}

fn code(status: &UpdaterStatus) -> Option<&str> {
    status.error.as_ref().map(|error| error.code.as_str())
}

fn authorized(server: &TestServer) -> usize {
    let requests = server.requests();
    requests
        .iter()
        .filter(|r| r.headers.contains_key("authorization"))
        .count()
}

#[test]
fn publico_sin_permiso_encuentra_la_version_sin_authorization() {
    tauri::async_runtime::block_on(async {
        let server = repo(BAD_SIGNATURE, None);
        let fixture = without_token(&server.base());
        let status = fixture.service.check(false).await;
        assert_eq!(status.phase, UpdaterPhase::Available);
        assert!(!status.has_token && !status.token_ignored);
        let requests = server.requests();
        assert_eq!(requests.len(), 2);
        assert_eq!(authorized(&server), 0);
        for request in requests {
            assert_eq!(
                request
                    .headers
                    .get("x-github-api-version")
                    .map(String::as_str),
                Some("2022-11-28")
            );
            assert!(request.headers.contains_key("user-agent"));
        }
    });
}

#[test]
fn privado_sin_permiso_pide_configurarlo_y_solo_reintenta_al_dia() {
    tauri::async_runtime::block_on(async {
        let server = always(404, Vec::new());
        let app = mock_app(false);
        let fixture = without_token(&server.base());
        let start = now_ms();
        let cycle = fixture.service.run_cycle(app.handle(), start).await;
        assert_eq!(cycle.wait, DAY);
        let status = fixture.service.status().expect("status");
        assert_eq!(code(&status), Some("updater_no_token"));
        fixture.service.run_cycle(app.handle(), start + HOUR).await;
        fixture
            .service
            .run_cycle(app.handle(), start + 23 * HOUR)
            .await;
        assert_eq!(server.requests().len(), 1);
        assert_eq!(authorized(&server), 0);
    });
}

#[test]
fn la_cabecera_de_espera_se_respeta_con_suelo_y_tope() {
    let wait = |retry: Option<&str>, remaining: Option<&str>, reset: Option<&str>| {
        rate_limit_wait(retry, remaining, reset, 1_000)
    };
    assert_eq!(wait(Some("120"), None, None), 120);
    assert_eq!(wait(None, Some("0"), Some("2800")), 1_800);
    assert_eq!(wait(None, None, None), 60);
    assert_eq!(wait(Some("1"), None, None), 60);
    assert_eq!(wait(Some("9999999"), None, None), 6 * 60 * 60);
    assert_eq!(wait(None, Some("0"), Some("5")), 60);
    assert_eq!(wait(None, Some("12"), Some("999999")), 60);
}

#[test]
fn el_limite_de_peticiones_no_es_un_error_de_permiso() {
    tauri::async_runtime::block_on(async {
        let app = mock_app(false);
        for (status_code, headers, expected) in [
            (403, vec![("x-ratelimit-remaining", "0".to_string())], 60),
            (429, vec![("retry-after", "1800".to_string())], 1_800),
            (403, vec![("retry-after", "7200".to_string())], 7_200),
        ] {
            let server = always(status_code, headers);
            let fixture = without_token(&server.base());
            let cycle = fixture.service.run_cycle(app.handle(), now_ms()).await;
            assert_eq!(cycle.wait, Duration::from_secs(expected));
            let status = fixture.service.status().expect("status");
            assert_eq!(code(&status), Some("updater_rate_limited"));
            assert!(status
                .error
                .expect("error")
                .message
                .contains("No es un problema de permiso"));
        }
    });
}

#[test]
fn permiso_caducado_con_repo_publico_sigue_sin_el_y_no_lo_borra() {
    tauri::async_runtime::block_on(async {
        for rejected in [401, 403] {
            let server = repo(TEST_ONLY_SIGNATURE, Some(rejected));
            let app = mock_app(false);
            let store = MemoryStore::with(Some(TEST_TOKEN));
            let mut fixture = Fixture::with_store(&server.base(), store.clone());
            fixture.service.pubkey = TEST_ONLY_PUBKEY.into();
            let status = fixture.service.check(false).await;
            assert_eq!(status.phase, UpdaterPhase::Available);
            assert!(status.token_ignored && status.has_token);
            assert_eq!(store.snapshot().as_deref(), Some(TEST_TOKEN));
            let before = authorized(&server);
            let status = fixture.service.install(app.handle(), false).await;
            // La búsqueda previa prueba el permiso una vez; la descarga no lo manda.
            assert_eq!(authorized(&server), before + 1, "{:?}", status.error);
            #[cfg(target_os = "macos")]
            assert_eq!(status.phase, UpdaterPhase::Ready);
        }
    });
}

#[test]
fn permiso_caducado_con_repo_privado_sigue_siendo_un_error_de_permiso() {
    tauri::async_runtime::block_on(async {
        let server = TestServer::start(Arc::new(|request, _| {
            let auth = request.headers.contains_key("authorization");
            TestResponse::status(if auth { 401 } else { 404 })
        }));
        let fixture = Fixture::with_store(&server.base(), MemoryStore::with(Some(TEST_TOKEN)));
        let status = fixture.service.check(false).await;
        assert_eq!(code(&status), Some("updater_unauthorized"));
    });
}

/// Busca, descarga, verifica y sustituye la app sin permiso guardado.
#[cfg(target_os = "macos")]
#[test]
fn flujo_automatico_completo_sin_permiso() {
    tauri::async_runtime::block_on(async {
        let server = repo(TEST_ONLY_SIGNATURE, None);
        let app = mock_app(false);
        let mut fixture = without_token(&server.base());
        fixture.service.pubkey = TEST_ONLY_PUBKEY.into();
        let cycle = fixture.service.run_cycle(app.handle(), now_ms()).await;
        assert_eq!(cycle.outcome, AutoOutcome::Installed("9.9.9".into()));
        assert_eq!(fake_binary(&fixture), b"nueva");
        assert_eq!(authorized(&server), 0);
        assert!(server
            .requests()
            .iter()
            .any(|r| r.path.ends_with("/assets/202")));
    });
}

#[test]
fn sin_permiso_una_firma_mala_se_rechaza() {
    tauri::async_runtime::block_on(async {
        let server = repo(BAD_SIGNATURE, None);
        let app = mock_app(false);
        let fixture = without_token(&server.base());
        let cycle = fixture.service.run_cycle(app.handle(), now_ms()).await;
        assert_eq!(
            cycle.outcome,
            AutoOutcome::Failed("updater_invalid_signature".into())
        );
        assert_eq!(fake_binary(&fixture), b"anterior");
        assert_eq!(authorized(&server), 0);
    });
}

#[test]
fn limite_durante_la_descarga_sin_permiso() {
    tauri::async_runtime::block_on(async {
        let target = tauri_plugin_updater::target().expect("target");
        for limited in ["/releases/assets/202", "plugin"] {
            let target = target.clone();
            let reads = std::sync::atomic::AtomicUsize::new(0);
            let server = TestServer::start(Arc::new(move |request, base| {
                let limit = || {
                    let mut response = TestResponse::status(429);
                    response.headers = vec![("retry-after".into(), "600".into())];
                    response
                };
                if request.path == format!("{REPO_PATH}/releases/latest") {
                    TestResponse::json(200, release_json("9.9.9", "Notas", 101))
                } else if request.path == format!("{REPO_PATH}/releases/assets/101") {
                    // La segunda lectura del manifiesto la hace el plugin.
                    let read = reads.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                    if limited == "plugin" && read > 0 {
                        return limit();
                    }
                    TestResponse::json(
                        200,
                        manifest_json(base, "9.9.9", BAD_SIGNATURE, 202, &target),
                    )
                } else {
                    limit()
                }
            }));
            let app = mock_app(false);
            let fixture = without_token(&server.base());
            let status = fixture.service.install(app.handle(), false).await;
            assert_eq!(code(&status), Some("updater_rate_limited"), "{limited}");
        }
    });
}

struct BrokenStore;
impl TokenStore for BrokenStore {
    fn get(&self) -> AppResult<String> {
        Err(AppError::UpdaterKeyring)
    }
    fn exists(&self) -> AppResult<bool> {
        Err(AppError::UpdaterKeyring)
    }
    fn set(&self, _: &str) -> AppResult<()> {
        Err(AppError::UpdaterKeyring)
    }
    fn delete(&self) -> AppResult<()> {
        Err(AppError::UpdaterKeyring)
    }
}

#[test]
fn sin_llavero_el_repo_publico_funciona_y_el_privado_lo_dice() {
    tauri::async_runtime::block_on(async {
        let public = repo(BAD_SIGNATURE, None);
        let private = always(404, Vec::new());
        for (server, phase, error) in [
            (&public, UpdaterPhase::Available, None),
            (&private, UpdaterPhase::Error, Some("updater_keyring")),
        ] {
            let path = temp_path("no-keyring");
            let service = UpdaterService::with_parts(
                path.clone(),
                Box::new(BrokenStore),
                "cHVibGlj",
                "1.0.0",
                &tauri_plugin_updater::target().expect("target"),
                InstallKind::MacosApp,
                local_net(&server.base()),
            );
            let status = service.check(false).await;
            assert_eq!((status.phase.clone(), code(&status)), (phase, error));
            let _ = fs::remove_dir_all(path.parent().expect("parent"));
        }
    });
}
