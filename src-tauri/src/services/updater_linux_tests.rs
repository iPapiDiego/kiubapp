//! U1, U3, U5, U6 y U7 (1.3.0): actualización desde la app en deb, rpm y Arch.
//!
//! Sin `pkexec` ni gestores reales: un ejecutor falso anota lo que se habría lanzado.
//! Registro en `updater.rs`, junto a los demás módulos de prueba:
//!
//! ```ignore
//! #[cfg(test)]
//! #[path = "updater_linux_tests.rs"]
//! mod linux_tests;
//! ```
use super::auto::AutoOutcome;
use super::auto_tests::{mock_app, FAKE_ARCHIVE, TEST_ONLY_PUBKEY, TEST_ONLY_SIGNATURE};
use super::linux_package::{
    detect_family, helper_args, helper_result, HelperRunner, PackageFamily, HELPER_PATH,
};
use super::test_server::*;
use super::*;
use std::{
    ffi::OsString,
    fs,
    path::{Path, PathBuf},
    sync::{atomic::Ordering, Arc, Mutex},
};
use tauri::{test::MockRuntime, Listener, Manager};

const FAMILIES: [PackageFamily; 3] = [PackageFamily::Deb, PackageFamily::Rpm, PackageFamily::Arch];
/// SHA-256 de `tests/fixtures/updater/falso.app.tar.gz`, que aquí hace de paquete.
const PAYLOAD_SHA256: &str = "8802a88abe9db6a2b4ea5e744798b7942abfff43a712a029a24f70c778d31a20";
const APPIMAGE_TARGET: &str = "linux-x86_64";

// --- U1: de qué paquete es el ejecutable ---------------------------------

const EXECUTABLE: &str = "/usr/bin/whatsapp-app";

/// Gestores del equipo: `(programa, salida)`; lo demás no existe o no es dueño.
fn detect(owners: &[(&str, &str)]) -> Option<PackageFamily> {
    detect_family(Path::new(EXECUTABLE), &|program, args| {
        assert_eq!(args.last().copied(), Some(EXECUTABLE), "{program}");
        owners
            .iter()
            .find(|(name, _)| *name == program)
            .map(|(_, output)| output.to_string())
    })
}

#[test]
fn la_familia_la_decide_el_paquete_dueno_del_ejecutable() {
    let deb = ("dpkg-query", "kiub-app: /usr/bin/whatsapp-app\n");
    let rpm = ("rpm", "kiub-app");
    let arch = ("pacman", "kiubapp\n");
    assert_eq!(detect(&[deb]), Some(PackageFamily::Deb));
    assert_eq!(detect(&[rpm]), Some(PackageFamily::Rpm));
    // El paquete de Arch reempaqueta el .deb y puede haber `dpkg` instalado sin ser el dueño.
    assert_eq!(detect(&[arch]), Some(PackageFamily::Arch));
}

#[test]
fn sin_dueno_conocido_no_hay_familia() {
    assert_eq!(detect(&[]), None);
    assert_eq!(
        detect(&[("dpkg-query", "otra-app: /usr/bin/whatsapp-app\n")]),
        None
    );
    assert_eq!(detect(&[("rpm", "otra-app")]), None);
    assert_eq!(detect(&[("pacman", "otra-app\n")]), None);
    assert_eq!(detect(&[("rpm", "")]), None);
}

#[test]
fn cada_familia_busca_su_clave_en_latest_json() {
    assert_eq!(
        FAMILIES.map(PackageFamily::target),
        [
            "linux-x86_64-deb",
            "linux-x86_64-rpm",
            "linux-x86_64-pacman"
        ]
    );
}

// --- U4 y U5: la orden privilegiada y sus códigos ------------------------

#[test]
fn pkexec_recibe_el_ayudante_fijo_y_argumentos_separados() {
    assert_eq!(HELPER_PATH, "/usr/lib/kiubapp/kiubapp-update-helper");
    let odd = Path::new("/tmp/a b;$(touch x)/kiubapp.deb");
    for (family, name) in FAMILIES.into_iter().zip(["deb", "rpm", "arch"]) {
        let expected: Vec<OsString> = vec![
            HELPER_PATH.into(),
            name.into(),
            odd.into(),
            PAYLOAD_SHA256.into(),
        ];
        assert_eq!(helper_args(family, odd, PAYLOAD_SHA256), expected);
    }
}

#[test]
fn cada_salida_del_ayudante_tiene_su_codigo() {
    let cases = [
        (Some(126), "updater_auth_dismissed"),
        (Some(127), "updater_auth_unavailable"),
        (Some(10), "updater_package_busy"),
        (Some(11), "updater_dependency_missing"),
        (Some(4), "updater_package_mismatch"),
        (Some(3), "updater_invalid_signature"),
        (Some(1), "updater_install_failed"),
        (Some(2), "updater_install_failed"),
        (Some(5), "updater_install_failed"),
        (None, "updater_install_failed"),
    ];
    assert!(helper_result(Some(0)).is_ok());
    for (exit, code) in cases {
        let error = helper_result(exit).err().map(|error| error.to_string());
        assert_eq!(error.as_deref(), Some(code), "salida {exit:?}");
        let info = error_info(&helper_result(exit).expect_err("error"));
        assert_ne!(info.message, "No se pudo completar la actualización.");
    }
}

// --- Servicio completo ----------------------------------------------------

/// Lo que habría lanzado `pkexec`, con el contenido del paquete en ese momento.
type Calls = Arc<Mutex<Vec<(Vec<OsString>, Option<Vec<u8>>)>>>;

fn fake_runner(exit: Option<i32>) -> (HelperRunner, Calls) {
    let calls = Calls::default();
    let seen = calls.clone();
    let runner: HelperRunner = Arc::new(move |args: &[OsString]| {
        let package = args.get(2).and_then(|path| fs::read(path).ok());
        if let Ok(mut calls) = seen.lock() {
            calls.push((args.to_vec(), package));
        }
        Ok(exit)
    });
    (runner, calls)
}

fn count(calls: &Calls) -> usize {
    calls.lock().expect("calls").len()
}

struct Release {
    version: &'static str,
    signature: &'static str,
    payload: &'static [u8],
    key: &'static str,
}
impl Default for Release {
    fn default() -> Self {
        Self {
            version: "9.9.9",
            signature: TEST_ONLY_SIGNATURE,
            payload: FAKE_ARCHIVE,
            key: "linux-x86_64-deb",
        }
    }
}

/// Publica una versión con una sola clave; `on_download` corre al pedir el paquete.
fn publish(release: Release, on_download: impl Fn() + Send + Sync + 'static) -> TestServer {
    TestServer::start(Arc::new(move |request, base| {
        let Release {
            version,
            signature,
            payload,
            key,
        } = &release;
        if request.path == format!("{REPO_PATH}/releases/latest") {
            TestResponse::json(200, release_json(version, "Notas", 101))
        } else if request.path == format!("{REPO_PATH}/releases/assets/101") {
            TestResponse::json(200, manifest_json(base, version, signature, 202, key))
        } else if request.path == format!("{REPO_PATH}/releases/assets/202") {
            on_download();
            TestResponse::raw(payload)
        } else {
            TestResponse::status(404)
        }
    }))
}

struct Installed {
    service: UpdaterService,
    calls: Calls,
    prefs: PathBuf,
}
impl Drop for Installed {
    fn drop(&mut self) {
        if let Some(parent) = self.prefs.parent() {
            let _ = fs::remove_dir_all(parent);
        }
    }
}

/// App instalada como paquete (versión 1.0.0) con la clave de prueba.
fn installed(
    base: &str,
    family: Option<PackageFamily>,
    runner: (HelperRunner, Calls),
) -> Installed {
    let prefs = temp_path("linux-package");
    let service = UpdaterService::with_parts(
        prefs.clone(),
        Box::new(MemoryStore::with(None)),
        TEST_ONLY_PUBKEY.trim(),
        "1.0.0",
        APPIMAGE_TARGET,
        InstallKind::LinuxDeb,
        local_net(base),
    )
    .with_package(family, runner.0);
    Installed {
        service,
        calls: runner.1,
        prefs,
    }
}

fn deb_with_exit(base: &str, exit: i32) -> Installed {
    installed(base, Some(PackageFamily::Deb), fake_runner(Some(exit)))
}

async fn check_and_install(app: &tauri::App<MockRuntime>, linux: &Installed) -> UpdaterStatus {
    let found = linux.service.check(false).await;
    assert_eq!(found.phase, UpdaterPhase::Available);
    linux.service.install(app.handle(), false).await
}

fn error_code(status: &UpdaterStatus) -> Option<&str> {
    status.error.as_ref().map(|error| error.code.as_str())
}

#[test]
fn ofrece_instalar_solo_si_se_sabe_el_paquete() {
    tauri::async_runtime::block_on(async {
        for (family, name) in FAMILIES.into_iter().zip(["deb", "rpm", "arch"]) {
            let key = family.target();
            let server = publish(
                Release {
                    key,
                    ..Release::default()
                },
                || {},
            );
            let linux = installed(&server.base(), Some(family), fake_runner(Some(0)));
            let status = linux.service.check(false).await;
            assert_eq!(status.phase, UpdaterPhase::Available, "{key}");
            assert!(status.can_install, "{key}");
            let json = serde_json::to_value(&status).expect("json");
            assert_eq!(json["packageFamily"], name);
            assert_eq!(count(&linux.calls), 0);
        }
    });
}

#[test]
fn sin_familia_queda_el_respaldo_de_github() {
    tauri::async_runtime::block_on(async {
        let release = Release {
            key: APPIMAGE_TARGET,
            ..Release::default()
        };
        let server = publish(release, || {});
        let app = mock_app(false);
        let linux = installed(&server.base(), None, fake_runner(Some(0)));
        let found = linux.service.check(false).await;
        assert_eq!(found.phase, UpdaterPhase::Available);
        assert!(!found.can_install);
        let status = linux.service.install(app.handle(), false).await;
        assert_eq!(error_code(&status), Some("updater_deb_manual"));
        assert_eq!(count(&linux.calls), 0);
    });
}

#[test]
fn version_publicada_sin_paquete_de_esta_familia_se_avisa_sin_instalar() {
    tauri::async_runtime::block_on(async {
        let release = Release {
            key: APPIMAGE_TARGET,
            ..Release::default()
        };
        let server = publish(release, || {});
        let linux = installed(
            &server.base(),
            Some(PackageFamily::Rpm),
            fake_runner(Some(0)),
        );
        let status = linux.service.check(false).await;
        assert_eq!(status.phase, UpdaterPhase::Available);
        assert!(!status.can_install);
        assert!(status.error.is_none());
        assert_eq!(count(&linux.calls), 0);
    });
}

#[test]
fn instala_el_paquete_verificado_y_queda_listo_para_reiniciar() {
    tauri::async_runtime::block_on(async {
        let server = publish(Release::default(), || {});
        let app = mock_app(false);
        let phases = Arc::new(Mutex::new(Vec::<String>::new()));
        let seen = phases.clone();
        app.listen_any("updater://state", move |event| {
            let state: serde_json::Value =
                serde_json::from_str(event.payload()).unwrap_or_default();
            if let (Some(phase), Ok(mut phases)) = (state["phase"].as_str(), seen.lock()) {
                phases.push(phase.to_string());
            }
        });
        let linux = deb_with_exit(&server.base(), 0);
        let status = check_and_install(&app, &linux).await;
        assert_eq!(status.phase, UpdaterPhase::Ready, "{status:?}");
        assert!(status.error.is_none());
        let calls = linux.calls.lock().expect("calls").clone();
        assert_eq!(calls.len(), 1);
        let (args, package) = &calls[0];
        let path = PathBuf::from(&args[2]);
        assert!(path.is_absolute());
        assert_eq!(
            args,
            &helper_args(PackageFamily::Deb, &path, PAYLOAD_SHA256)
        );
        assert_eq!(package.as_deref(), Some(FAKE_ARCHIVE));
        assert!(!path.exists(), "el paquete descargado se borra");
        let phases = phases.lock().expect("phases").clone();
        for phase in ["downloading", "installing", "ready"] {
            assert!(
                phases.iter().any(|seen| seen == phase),
                "{phase}: {phases:?}"
            );
        }
        // El reinicio usa el camino de siempre.
        let restarting = linux.service.begin_restart().expect("restart");
        assert_eq!(restarting.phase, UpdaterPhase::Restarting);
    });
}

#[test]
fn firma_o_version_mala_no_ejecuta_nada_con_privilegios() {
    tauri::async_runtime::block_on(async {
        let app = mock_app(false);
        let tampered = Release {
            payload: b"paquete cambiado",
            ..Release::default()
        };
        // La firma de prueba es de la 9.9.9: anunciar otra versión debe rechazarse.
        let renamed = Release {
            version: "9.9.8",
            ..Release::default()
        };
        for release in [tampered, renamed] {
            let server = publish(release, || {});
            let linux = deb_with_exit(&server.base(), 0);
            let status = check_and_install(&app, &linux).await;
            assert_eq!(status.phase, UpdaterPhase::Error);
            assert_eq!(error_code(&status), Some("updater_invalid_signature"));
            assert_eq!(count(&linux.calls), 0);
        }
    });
}

#[test]
fn cancelar_la_contrasena_vuelve_a_disponible_sin_error() {
    tauri::async_runtime::block_on(async {
        let server = publish(Release::default(), || {});
        let app = mock_app(false);
        let linux = deb_with_exit(&server.base(), 126);
        let status = check_and_install(&app, &linux).await;
        assert_eq!(status.phase, UpdaterPhase::Available);
        assert!(status.error.is_none());
        assert!(status.progress.is_none());
        assert!(status.update.is_some() && status.can_install);
        assert_eq!(count(&linux.calls), 1);
        assert!(linux.service.begin_restart().is_err());
        // Se puede volver a pulsar «Actualizar».
        linux.service.install(app.handle(), false).await;
        assert_eq!(count(&linux.calls), 2);
    });
}

#[test]
fn un_fallo_al_instalar_deja_la_version_actual_y_su_mensaje() {
    tauri::async_runtime::block_on(async {
        let server = publish(Release::default(), || {});
        let app = mock_app(false);
        for (exit, code) in [
            (127, "updater_auth_unavailable"),
            (10, "updater_package_busy"),
            (11, "updater_dependency_missing"),
        ] {
            let linux = deb_with_exit(&server.base(), exit);
            let status = check_and_install(&app, &linux).await;
            assert_eq!(status.phase, UpdaterPhase::Error, "{exit}");
            assert_eq!(error_code(&status), Some(code));
            assert!(status.update.is_some(), "se puede ofrecer GitHub");
            assert!(linux.service.begin_restart().is_err());
        }
    });
}

#[test]
fn sin_pkexec_se_explica_como_falta_de_autorizacion() {
    tauri::async_runtime::block_on(async {
        let server = publish(Release::default(), || {});
        let app = mock_app(false);
        let runner: HelperRunner =
            Arc::new(|_: &[OsString]| Err(std::io::Error::from(std::io::ErrorKind::NotFound)));
        let linux = installed(
            &server.base(),
            Some(PackageFamily::Deb),
            (runner, Calls::default()),
        );
        let status = check_and_install(&app, &linux).await;
        assert_eq!(error_code(&status), Some("updater_auth_unavailable"));
    });
}

#[test]
fn la_automatica_nunca_abre_la_ventana_de_contrasena() {
    tauri::async_runtime::block_on(async {
        let server = publish(Release::default(), || {});
        let app = mock_app(false);
        let linux = deb_with_exit(&server.base(), 0);
        linux.service.set_auto_update(true).expect("on");
        linux.service.run_cycle(app.handle(), now_ms()).await;
        assert_eq!(
            linux.service.auto_install(app.handle()).await,
            AutoOutcome::Skipped
        );
        let status = linux.service.status().expect("status");
        assert_eq!(status.phase, UpdaterPhase::Available);
        assert_eq!(count(&linux.calls), 0);
    });
}

#[test]
fn bloqueada_no_instala_ni_antes_ni_despues_de_descargar() {
    tauri::async_runtime::block_on(async {
        let app = mock_app(false);
        let handle = app.handle().clone();
        let server = publish(Release::default(), move || {
            handle.state::<TestLock>().0.store(true, Ordering::Release);
        });
        let linux = deb_with_exit(&server.base(), 0);
        let during = check_and_install(&app, &linux).await;
        assert_eq!(error_code(&during), Some("updater_locked"));
        let before = linux.service.install(app.handle(), false).await;
        assert_eq!(error_code(&before), Some("updater_locked"));
        assert_eq!(count(&linux.calls), 0);
    });
}
