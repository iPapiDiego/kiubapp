//! Pruebas del plugin oficial de descarga, redirecciones y firma.
use super::network::{check_release, redirect_policy, verify_plugin_update, CheckOutcome};
use super::plugin::map_plugin_error;
use super::test_server::*;
use super::*;
use serde_json::json;
use std::sync::{Arc, Mutex};
use tauri_plugin_updater::UpdaterExt;

#[test]
fn plugin_updater_descarga_con_cabeceras_y_rechaza_firma_mala() {
    tauri::async_runtime::block_on(async {
        let target = tauri_plugin_updater::target().expect("updater target");
        let payload_server = TestServer::start(Arc::new(|request, _| {
            if request.path == "/download" {
                TestResponse::raw(b"payload-sin-firma-valida")
            } else {
                TestResponse::status(404)
            }
        }));
        let payload_url = format!("{}/download", payload_server.base());
        let origin = TestServer::start(Arc::new(move |request, base| {
            if request.path == format!("{REPO_PATH}/releases/assets/101") {
                return TestResponse::json(
                    200,
                    manifest_json(
                        base,
                        "9.9.9",
                        "bm90LWEtbWluaXNpZ24tc2lnbmF0dXJl",
                        202,
                        &target,
                    ),
                );
            }
            if request.path == format!("{REPO_PATH}/releases/assets/202") {
                return TestResponse::redirect(payload_url.clone());
            }
            TestResponse::status(404)
        }));
        let app = tauri::test::mock_builder()
            .plugin(tauri_plugin_updater::Builder::new().build())
            .build(tauri::generate_context!(
                assets = tauri::test::noop_assets(),
                test = true
            ))
            .expect("mock app");
        let net = local_net(&origin.base());
        let policy_net = net.clone();
        let endpoint =
            tauri::Url::parse(&format!("{}{REPO_PATH}/releases/assets/101", origin.base()))
                .expect("endpoint");
        let auth = format!("Bearer {TEST_TOKEN}");
        let updater = app
            .handle()
            .updater_builder()
            .pubkey("cHVibGlj")
            .endpoints(vec![endpoint])
            .expect("endpoints")
            .header("Authorization", auth)
            .expect("auth header")
            .header("Accept", "application/octet-stream")
            .expect("accept header")
            .configure_client(move |client| {
                let client = client.redirect(redirect_policy(policy_net.clone()));
                if policy_net.allow_http {
                    client
                } else {
                    client.https_only(true)
                }
            })
            .build()
            .expect("updater");
        let update = updater
            .check()
            .await
            .expect("plugin check")
            .expect("available update");
        let result = update.download(|_, _| {}, || {}).await;
        let error = result.expect_err("bad signature rejected");
        let mapped = map_plugin_error(error);
        assert!(matches!(mapped, AppError::UpdaterInvalidSignature));
        assert!(!mapped.to_string().contains(TEST_TOKEN));
        let origin_requests = origin.requests();
        let manifest_request = origin_requests
            .iter()
            .find(|request| request.path.ends_with("/releases/assets/101"))
            .expect("plugin manifest request");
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
        let download_request = origin_requests
            .iter()
            .find(|request| request.path.ends_with("/releases/assets/202"))
            .expect("plugin download request");
        assert_eq!(
            download_request.headers.get("accept").map(String::as_str),
            Some("application/octet-stream")
        );
        assert_eq!(
            download_request
                .headers
                .get("authorization")
                .map(String::as_str),
            Some(format!("Bearer {TEST_TOKEN}").as_str())
        );
        let redirected = payload_server
            .requests()
            .into_iter()
            .find(|request| request.path == "/download")
            .expect("redirected download");
        assert!(!redirected.headers.contains_key("authorization"));
        assert_eq!(
            redirected.headers.get("accept").map(String::as_str),
            Some("application/octet-stream")
        );
    });
}

#[test]
fn manifiesto_cambiado_entre_lecturas_rechaza_sin_pedir_token_a_otro_dominio() {
    tauri::async_runtime::block_on(async {
        let target = tauri_plugin_updater::target().expect("updater target");
        let evil = TestServer::start(Arc::new(|_, _| TestResponse::raw(b"evil")));
        let evil_url = format!("{}{REPO_PATH}/releases/assets/999", evil.base());
        let reads = Arc::new(Mutex::new(0u32));
        let reads_handler = Arc::clone(&reads);
        let evil_handler = evil_url.clone();
        let target_handler = target.clone();
        let origin = TestServer::start(Arc::new(move |request, base| {
            if request.path == format!("{REPO_PATH}/releases/latest") {
                return TestResponse::json(200, release_json("9.9.8", "Notas", 101));
            }
            if request.path == format!("{REPO_PATH}/releases/assets/101") {
                let mut count = reads_handler.lock().expect("reads");
                *count += 1;
                let first = *count == 1;
                let entry = if first {
                    json!({
                        "url": format!("{base}{REPO_PATH}/releases/assets/202"),
                        "signature": "ZmlybWEtcHJpbWVyYQ=="
                    })
                } else {
                    json!({
                        "url": evil_handler.clone(),
                        "signature": "ZmlybWEtc2VndW5kYQ=="
                    })
                };
                let mut platforms = serde_json::Map::new();
                platforms.insert(target_handler.clone(), entry);
                return TestResponse::json(
                    200,
                    json!({
                        "version": if first { "9.9.8" } else { "9.9.9" },
                        "notes": "Notas",
                        "platforms": platforms
                    }),
                );
            }
            TestResponse::status(404)
        }));
        let net = local_net(&origin.base());
        let token = SecretToken::parse(TEST_TOKEN).expect("token");
        let found = match check_release(&net, Some(&token), "0.1.0", &target)
            .await
            .expect("primera lectura")
        {
            CheckOutcome::Update(found) => found,
            CheckOutcome::UpToDate => panic!("se esperaba actualización"),
        };
        let app = tauri::test::mock_builder()
            .plugin(tauri_plugin_updater::Builder::new().build())
            .build(tauri::generate_context!(
                assets = tauri::test::noop_assets(),
                test = true
            ))
            .expect("mock app");
        let policy_net = net.clone();
        let endpoint =
            tauri::Url::parse(&format!("{}{REPO_PATH}/releases/assets/101", origin.base()))
                .expect("endpoint");
        let updater = app
            .handle()
            .updater_builder()
            .pubkey("cHVibGlj")
            .endpoints(vec![endpoint])
            .expect("endpoints")
            .header("Authorization", format!("Bearer {TEST_TOKEN}"))
            .expect("auth header")
            .header("Accept", "application/octet-stream")
            .expect("accept header")
            .configure_client(move |client| {
                let client = client.redirect(redirect_policy(policy_net.clone()));
                if policy_net.allow_http {
                    client
                } else {
                    client.https_only(true)
                }
            })
            .build()
            .expect("updater");
        let update = updater
            .check()
            .await
            .expect("segunda lectura")
            .expect("actualización");
        let error = verify_plugin_update(
            &found,
            &update.download_url,
            &update.version,
            &update.signature,
            &net,
        )
        .expect_err("debe rechazar el manifiesto cambiado");
        assert_eq!(error.to_string(), "updater_invalid_data");
        assert!(evil.requests().is_empty());
        let origin_requests = origin.requests();
        assert!(origin_requests.iter().all(|request| {
            request.path == format!("{REPO_PATH}/releases/latest")
                || request.path == format!("{REPO_PATH}/releases/assets/101")
        }));
    });
}

#[test]
fn segunda_lectura_exige_version_y_firma_iguales_a_lo_mostrado() {
    let server = TestServer::start(Arc::new(|_, _| TestResponse::status(404)));
    let net = local_net(&server.base());
    let expected = super::network::FoundUpdate {
        info: UpdateInfo {
            version: "0.2.0".into(),
            notes: "Notas".into(),
            published_at: None,
        },
        manifest_url: format!("{}{REPO_PATH}/releases/assets/101", server.base()),
        signature: "firma-esperada".into(),
    };
    let url = reqwest::Url::parse(&format!("{}{REPO_PATH}/releases/assets/303", server.base()))
        .expect("url");
    assert_eq!(
        verify_plugin_update(&expected, &url, "0.3.0", "firma-esperada", &net)
            .expect_err("versión distinta")
            .to_string(),
        "updater_invalid_data"
    );
    assert_eq!(
        verify_plugin_update(&expected, &url, "0.2.0", "firma-distinta", &net)
            .expect_err("firma distinta")
            .to_string(),
        "updater_invalid_signature"
    );
    assert!(verify_plugin_update(&expected, &url, "0.2.0", "firma-esperada", &net).is_ok());
    let evil =
        reqwest::Url::parse("https://evil.example/repos/iPapiDiego/whatsapp-app/releases/assets/1")
            .expect("url");
    assert_eq!(
        verify_plugin_update(&expected, &evil, "0.2.0", "firma-esperada", &net)
            .expect_err("dominio no permitido")
            .to_string(),
        "updater_invalid_data"
    );
}
