//! El repositorio pasó a llamarse `kiubapp`: las direcciones antiguas siguen valiendo.
use super::network::{check_release, verify_plugin_update, CheckOutcome};
use super::test_server::*;
use std::sync::Arc;

const NEW_PATH: &str = "/repos/iPapiDiego/kiubapp";

/// `latest.json` sigue apuntando a la ruta antigua (la 1.0.1 solo admite esa) y
/// GitHub la redirige a `/repositories/<id>`.
#[test]
fn a_manifest_with_the_old_repository_path_is_followed_through_the_redirect() {
    let server = TestServer::start(Arc::new(|request, base| {
        if request.path == format!("{NEW_PATH}/releases/latest") {
            return TestResponse::json(200, release_json("9.9.9", "notas", 101));
        }
        if request.path == format!("{NEW_PATH}/releases/assets/101") {
            return TestResponse::json(200, manifest_json(base, "9.9.9", "c2ln", 202, TARGET));
        }
        if request.path == format!("{REPO_PATH}/releases/assets/202") {
            let mut moved =
                TestResponse::redirect(format!("{base}/repositories/7/releases/assets/202"));
            moved.status = 301;
            return moved;
        }
        if request.path == "/repositories/7/releases/assets/202" {
            return TestResponse::raw(b"paquete");
        }
        TestResponse::status(404)
    }));
    let mut net = local_net(&server.base());
    net.repo = "iPapiDiego/kiubapp".to_string();

    tauri::async_runtime::block_on(async {
        let outcome = check_release(&net, None, "1.1.0", TARGET)
            .await
            .expect("check");
        let CheckOutcome::Update(found) = outcome else {
            panic!("se esperaba una actualización");
        };
        let download = format!("{}{REPO_PATH}/releases/assets/202", server.base());
        let url = reqwest::Url::parse(&download).expect("url");
        verify_plugin_update(&found, &url, "9.9.9", "c2ln", &net).expect("misma descarga");

        let client = reqwest::Client::builder()
            .redirect(super::network::redirect_policy(net.clone()))
            .build()
            .expect("cliente");
        let body = client
            .get(url)
            .send()
            .await
            .expect("descarga")
            .bytes()
            .await
            .expect("cuerpo");
        assert_eq!(body.as_ref(), b"paquete");

        let other = format!("{}/repos/otro/kiubapp/releases/assets/202", server.base());
        let other = reqwest::Url::parse(&other).expect("url");
        assert!(verify_plugin_update(&found, &other, "9.9.9", "c2ln", &net).is_err());
    });
}

/// Quien actualiza desde la 1.0.1 conserva `/Applications/WhatsApp.app` aunque el paquete
/// traiga `KiubApp.app`. Paquete falso firmado con una clave desechable.
#[cfg(target_os = "macos")]
#[test]
fn the_macos_updater_replaces_the_app_where_it_is() {
    use tauri_plugin_updater::UpdaterExt;

    const PACKAGE: &[u8] = include_bytes!("../../../tests/fixtures/updater-app/KiubApp.app.tar.gz");
    const SIGNATURE: &str =
        include_str!("../../../tests/fixtures/updater-app/KiubApp.app.tar.gz.sig");
    const PUBLIC_KEY: &str =
        include_str!("../../../tests/fixtures/updater-app/clave-de-prueba.pub");

    let apps = temp_path("apps").with_extension("d");
    let binaries = apps.join("WhatsApp.app/Contents/MacOS");
    std::fs::create_dir_all(&binaries).expect("app falsa");
    std::fs::write(binaries.join("whatsapp-app"), "vieja").expect("binario falso");

    let server = TestServer::start(Arc::new(|request, base| match request.path.as_str() {
        "/latest.json" => {
            let target = tauri_plugin_updater::target().expect("target");
            TestResponse::json(
                200,
                serde_json::json!({
                    "version": "9.9.9",
                    "platforms": { target: {
                        "url": format!("{base}/paquete"),
                        "signature": SIGNATURE.trim(),
                    } },
                }),
            )
        }
        "/paquete" => TestResponse::raw(PACKAGE),
        _ => TestResponse::status(404),
    }));

    tauri::async_runtime::block_on(async {
        let app = tauri::test::mock_builder()
            .plugin(tauri_plugin_updater::Builder::new().build())
            .build(tauri::generate_context!(
                assets = tauri::test::noop_assets(),
                test = true
            ))
            .expect("mock app");
        let endpoint =
            tauri::Url::parse(&format!("{}/latest.json", server.base())).expect("endpoint");
        let update = app
            .handle()
            .updater_builder()
            .executable_path(binaries.join("whatsapp-app"))
            .pubkey(PUBLIC_KEY.trim())
            .endpoints(vec![endpoint])
            .expect("endpoints")
            .build()
            .expect("updater")
            .check()
            .await
            .expect("check")
            .expect("actualización");
        let bytes = update
            .download(|_, _| {}, || {})
            .await
            .expect("descarga firmada");
        update.install(bytes).expect("instalación");
    });

    assert_eq!(
        std::fs::read_to_string(binaries.join("whatsapp-app")).expect("binario"),
        "nueva"
    );
    assert!(!apps.join("KiubApp.app").exists());
    let _ = std::fs::remove_dir_all(apps);
}
