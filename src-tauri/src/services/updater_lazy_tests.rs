//! La detección de paquetes no bloquea el arranque y se comparte entre consultas.
use super::{linux_package::PackageFamily, test_server::*, *};
use std::sync::{
    atomic::{AtomicBool, AtomicUsize, Ordering},
    Arc,
};
use std::time::Duration;

#[test]
fn detectar_es_perezoso_no_bloquea_y_se_comparte() {
    tauri::async_runtime::block_on(async {
        let calls = Arc::new(AtomicUsize::new(0));
        let gate = Arc::new(AtomicBool::new(false));
        let detector_calls = calls.clone();
        let detector_gate = gate.clone();
        let service = Arc::new(
            UpdaterService::with_parts(
                temp_path("lazy-package"),
                Box::new(MemoryStore::with(None)),
                "key",
                "1.0.0",
                "linux-x86_64",
                InstallKind::LinuxDeb,
                local_net("http://127.0.0.1"),
            )
            .with_detector(Arc::new(move || {
                detector_calls.fetch_add(1, Ordering::SeqCst);
                while !detector_gate.load(Ordering::SeqCst) {
                    std::thread::sleep(Duration::from_millis(1));
                }
                Some(PackageFamily::Deb)
            })),
        );
        assert_eq!(calls.load(Ordering::SeqCst), 0);
        assert!(service.status().expect("status").package_family.is_none());
        let first_service = service.clone();
        let first =
            tauri::async_runtime::spawn(
                async move { first_service.resolve_package_family().await },
            );
        let second_service = service.clone();
        let second =
            tauri::async_runtime::spawn(
                async move { second_service.resolve_package_family().await },
            );
        tokio::time::timeout(Duration::from_secs(3), async {
            while calls.load(Ordering::SeqCst) == 0 {
                tokio::task::yield_now().await;
            }
        })
        .await
        .expect("detección iniciada");
        assert!(service
            .status()
            .expect("status sin bloqueo")
            .package_family
            .is_none());
        gate.store(true, Ordering::SeqCst);
        assert_eq!(first.await.expect("tarea"), Some(PackageFamily::Deb));
        assert_eq!(second.await.expect("tarea"), Some(PackageFamily::Deb));
        assert_eq!(
            service.status().expect("status actualizado").package_family,
            Some(PackageFamily::Deb)
        );
        assert_eq!(
            service.resolve_package_family().await,
            Some(PackageFamily::Deb)
        );
        assert_eq!(calls.load(Ordering::SeqCst), 1);
    });
}

#[test]
fn tambien_se_cachea_la_ausencia_de_paquete() {
    tauri::async_runtime::block_on(async {
        let calls = Arc::new(AtomicUsize::new(0));
        let detector_calls = calls.clone();
        let service = UpdaterService::with_parts(
            temp_path("lazy-none"),
            Box::new(MemoryStore::with(None)),
            "key",
            "1.0.0",
            "linux-x86_64",
            InstallKind::LinuxDeb,
            local_net("http://127.0.0.1"),
        )
        .with_detector(Arc::new(move || {
            detector_calls.fetch_add(1, Ordering::SeqCst);
            None
        }));
        assert_eq!(service.resolve_package_family().await, None);
        assert_eq!(service.resolve_package_family().await, None);
        assert_eq!(calls.load(Ordering::SeqCst), 1);
    });
}

#[test]
fn anuncia_la_familia_antes_de_esperar_la_red() {
    use super::auto_tests::mock_app;
    use tauri::Listener;
    tauri::async_runtime::block_on(async {
        let gate = Arc::new(AtomicBool::new(false));
        let network_gate = gate.clone();
        let server = TestServer::start(Arc::new(move |_, _| {
            while !network_gate.load(Ordering::SeqCst) {
                std::thread::sleep(Duration::from_millis(1));
            }
            TestResponse::status(404)
        }));
        let service = Arc::new(
            UpdaterService::with_parts(
                temp_path("lazy-event"),
                Box::new(MemoryStore::with(None)),
                "key",
                "1.0.0",
                "linux-x86_64",
                InstallKind::LinuxDeb,
                local_net(&server.base()),
            )
            .with_detector(Arc::new(|| Some(PackageFamily::Deb))),
        );
        let app = mock_app(false);
        let seen = Arc::new(AtomicBool::new(false));
        let event_seen = seen.clone();
        app.listen_any("updater://state", move |event| {
            if event.payload().contains("\"packageFamily\":\"deb\"") {
                event_seen.store(true, Ordering::SeqCst);
            }
        });
        let handle = app.handle().clone();
        let task =
            tauri::async_runtime::spawn(
                async move { service.check_and_emit(&handle, false).await },
            );
        let event_before_reply = tokio::time::timeout(Duration::from_secs(3), async {
            while !seen.load(Ordering::SeqCst) {
                tokio::task::yield_now().await;
            }
        })
        .await
        .is_ok();
        gate.store(true, Ordering::SeqCst);
        let _ = task.await;
        assert!(
            event_before_reply,
            "la familia se anuncia antes de que responda GitHub"
        );
    });
}
