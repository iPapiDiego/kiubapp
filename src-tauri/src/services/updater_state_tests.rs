//! Pruebas de caché del llavero y del estado listo para reiniciar.
use super::test_server::*;
use super::*;
use serde_json::json;
use std::fs;

#[test]
fn llavero_se_cachea_y_no_se_toca_sin_clave_publica() {
    tauri::async_runtime::block_on(async {
        let path = temp_path("cache-config");
        let store = MemoryStore::with(Some(TEST_TOKEN));
        let service = UpdaterService::with_parts(
            path.clone(),
            Box::new(store.clone()),
            "cHVibGlj",
            "0.1.0",
            TARGET,
            InstallKind::MacosApp,
            local_net("http://127.0.0.1:1"),
        );
        for _ in 0..3 {
            assert!(service.status().expect("status").has_token);
        }
        assert_eq!(store.reads(), 1);
        let _ = fs::remove_dir_all(path.parent().expect("parent"));

        let path = temp_path("cache-empty");
        let empty_store = MemoryStore::with(Some(TEST_TOKEN));
        let service = UpdaterService::with_parts(
            path.clone(),
            Box::new(empty_store.clone()),
            "",
            "0.1.0",
            TARGET,
            InstallKind::MacosApp,
            local_net("http://127.0.0.1:1"),
        );
        for _ in 0..3 {
            let status = service.status().expect("status");
            assert!(!status.has_token);
            assert_eq!(status.phase, UpdaterPhase::Unconfigured);
        }
        assert!(service.clear_token().is_err());
        assert!(service.save_token(TEST_TOKEN).await.is_err());
        assert_eq!(empty_store.snapshot().as_deref(), Some(TEST_TOKEN));
        assert_eq!(empty_store.reads(), 0);
        let _ = fs::remove_dir_all(path.parent().expect("parent"));

        let server = TestServer::start(Arc::new(|request, _| {
            if request.path == REPO_PATH {
                TestResponse::json(200, json!({"id": 1}))
            } else {
                TestResponse::status(404)
            }
        }));
        let store = MemoryStore::with(None);
        let (service, path) = local_service(
            &server.base(),
            store.clone(),
            "0.1.0",
            TARGET,
            InstallKind::MacosApp,
        );
        assert!(!service.status().expect("status").has_token);
        assert_eq!(store.reads(), 1);
        let saved = service.save_token(TEST_TOKEN).await.expect("save token");
        assert!(saved.has_token);
        assert!(service.status().expect("status").has_token);
        assert_eq!(store.reads(), 1);
        let cleared = service.clear_token().expect("clear token");
        assert!(!cleared.has_token);
        assert!(!service.status().expect("status").has_token);
        assert_eq!(store.reads(), 1);
        let _ = fs::remove_dir_all(path.parent().expect("parent"));
    });
}

#[test]
fn buscar_no_borra_ready_ni_restarting() {
    tauri::async_runtime::block_on(async {
        let server = TestServer::start(Arc::new(|_, _| TestResponse::status(500)));
        for phase in [UpdaterPhase::Ready, UpdaterPhase::Restarting] {
            let (service, path) = local_service(
                &server.base(),
                MemoryStore::with(Some(TEST_TOKEN)),
                "0.1.0",
                TARGET,
                InstallKind::MacosApp,
            );
            let update = UpdateInfo {
                version: "0.2.0".into(),
                notes: "Notas".into(),
                published_at: None,
            };
            {
                let mut inner = service.lock_inner().expect("inner");
                inner.phase = phase.clone();
                inner.update = Some(update);
            }
            let status = service.check(false).await;
            assert_eq!(status.phase, phase);
            assert_eq!(
                status.update.as_ref().map(|info| info.version.as_str()),
                Some("0.2.0")
            );
            assert!(status.error.is_none());
            assert!(server.requests().is_empty());
            let _ = fs::remove_dir_all(path.parent().expect("parent"));
        }
    });
}
