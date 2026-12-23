//! Actualización automática con el servidor local y la app simulada.
use super::auto::{parse_df, AutoOutcome, Blocker};
use super::store::read_preferences;
use super::test_server::*;
use super::*;
use std::{
    fs,
    path::PathBuf,
    sync::{atomic::AtomicBool, atomic::Ordering, Arc},
    time::Duration,
};
use tauri::test::MockRuntime;

const HOUR: u64 = 60 * 60 * 1000;
const DAY: Duration = Duration::from_secs(24 * 60 * 60);

pub(super) fn mock_app(locked: bool) -> tauri::App<MockRuntime> {
    let app = tauri::test::mock_builder()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .build(tauri::generate_context!(
            assets = tauri::test::noop_assets(),
            test = true
        ))
        .expect("mock app");
    app.manage(TestLock(AtomicBool::new(locked)));
    app
}

/// Publica `version` con una firma que no vale.
fn server(version: &'static str) -> TestServer {
    serve(
        version,
        "bm90LWEtbWluaXNpZ24tc2lnbmF0dXJl",
        b"payload-sin-firma-valida",
    )
}
fn serve(version: &'static str, signature: &'static str, payload: &'static [u8]) -> TestServer {
    let target = tauri_plugin_updater::target().expect("target");
    TestServer::start(Arc::new(move |request, base| {
        if request.path == format!("{REPO_PATH}/releases/latest") {
            TestResponse::json(200, release_json(version, "Notas", 101))
        } else if request.path == format!("{REPO_PATH}/releases/assets/101") {
            TestResponse::json(200, manifest_json(base, version, signature, 202, &target))
        } else if request.path == format!("{REPO_PATH}/releases/assets/202") {
            TestResponse::raw(payload)
        } else {
            TestResponse::status(404)
        }
    }))
}

pub(super) struct Fixture {
    pub(super) service: UpdaterService,
    prefs: PathBuf,
    root: PathBuf,
}
impl Fixture {
    fn new(base: &str) -> Self {
        Self::with_store(base, MemoryStore::with(Some(TEST_TOKEN)))
    }
    pub(super) fn with_store(base: &str, store: MemoryStore) -> Self {
        let target = tauri_plugin_updater::target().expect("target");
        let (mut service, prefs) =
            local_service(base, store, "1.0.0", &target, InstallKind::MacosApp);
        let root = prefs.parent().expect("parent").join("apps");
        let executable = root.join("Fake.app/Contents/MacOS/whatsapp-app");
        fs::create_dir_all(executable.parent().expect("bin")).expect("fake app");
        fs::write(&executable, b"anterior").expect("fake binary");
        service.auto.executable = Some(executable);
        service.auto.free_space = |_| Some(u64::MAX);
        Self {
            service,
            prefs,
            root,
        }
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(self.prefs.parent().expect("parent"));
    }
}

fn downloads(server: &TestServer) -> usize {
    let asset = format!("{REPO_PATH}/releases/assets/202");
    server.requests().iter().filter(|r| r.path == asset).count()
}
fn searches(server: &TestServer) -> usize {
    let latest = format!("{REPO_PATH}/releases/latest");
    server
        .requests()
        .iter()
        .filter(|r| r.path == latest)
        .count()
}

#[test]
fn con_la_clave_publica_del_proyecto_queda_configurada_sin_permiso() {
    let app = mock_app(false);
    let pubkey = configured_pubkey(app.handle());
    let path = temp_path("real-pubkey");
    let service = UpdaterService::with_parts(
        path.clone(),
        Box::new(MemoryStore::with(None)),
        &pubkey,
        "1.0.0",
        TARGET,
        InstallKind::MacosApp,
        local_net("http://127.0.0.1:1"),
    );
    let status = service.status().expect("status");
    assert!(status.configured);
    assert!(!status.has_token);
    assert_eq!(status.phase, UpdaterPhase::Idle);
    let _ = fs::remove_dir_all(path.parent().expect("parent"));
}

#[test]
fn ajustes_antiguos_conservan_la_busqueda_y_activan_la_instalacion() {
    let path = temp_path("old-prefs");
    fs::create_dir_all(path.parent().expect("parent")).expect("dir");
    fs::write(&path, r#"{"checkOnStartup":false,"lastCheckedAt":42}"#).expect("old prefs");
    let prefs = read_preferences(&path);
    assert!(!prefs.check_on_startup);
    assert_eq!(prefs.last_checked_at, Some(42));
    assert!(prefs.auto_update);
    assert_eq!(prefs.notified_version, None);
    let _ = fs::remove_dir_all(path.parent().expect("parent"));
}

#[test]
fn encendida_descarga_sola_y_una_firma_mala_no_deja_nada_listo() {
    tauri::async_runtime::block_on(async {
        let server = server("9.9.9");
        let app = mock_app(false);
        let fixture = Fixture::new(&server.base());
        let cycle = fixture.service.run_cycle(app.handle(), now_ms()).await;
        assert_eq!(
            cycle.outcome,
            AutoOutcome::Failed("updater_invalid_signature".into())
        );
        assert_eq!(cycle.wait, DAY);
        assert_eq!(downloads(&server), 1);
        let status = fixture.service.status().expect("status");
        assert_eq!(status.phase, UpdaterPhase::Error);
        assert!(!format!("{status:?}").contains(TEST_TOKEN));
        // No se repite hasta el día siguiente.
        fixture
            .service
            .run_cycle(app.handle(), now_ms() + HOUR)
            .await;
        assert_eq!(downloads(&server), 1);
        let binary = fixture.root.join("Fake.app/Contents/MacOS/whatsapp-app");
        assert_eq!(fs::read(binary).expect("binary"), b"anterior");
    });
}

#[test]
fn apagada_solo_avisa_y_sin_busqueda_no_hace_nada() {
    tauri::async_runtime::block_on(async {
        let server = server("9.9.9");
        let app = mock_app(false);
        let fixture = Fixture::new(&server.base());
        fixture.service.set_auto_update(false).expect("off");
        let cycle = fixture.service.run_cycle(app.handle(), now_ms()).await;
        assert_eq!(cycle.outcome, AutoOutcome::Skipped);
        let status = fixture.service.status().expect("status");
        assert_eq!(status.phase, UpdaterPhase::Available);
        assert_eq!(downloads(&server), 0);

        fixture.service.set_auto_update(true).expect("on");
        fixture
            .service
            .set_check_on_startup(false)
            .expect("no search");
        assert_eq!(
            fixture.service.auto_install(app.handle()).await,
            AutoOutcome::Skipped
        );
        let before = searches(&server);
        fixture
            .service
            .run_cycle(app.handle(), now_ms() + 48 * HOUR)
            .await;
        assert_eq!((searches(&server), downloads(&server)), (before, 0));
    });
}

#[test]
fn bloqueada_no_empieza_y_al_desbloquear_busca_si_ya_tocaba() {
    tauri::async_runtime::block_on(async {
        let server = server("9.9.9");
        let app = mock_app(true);
        let fixture = Fixture::new(&server.base());
        fixture.service.run_cycle(app.handle(), now_ms()).await;
        assert_eq!(searches(&server), 0);
        app.state::<TestLock>().0.store(false, Ordering::Release);
        fixture.service.run_cycle(app.handle(), now_ms()).await;
        assert_eq!(downloads(&server), 1);
        app.state::<TestLock>().0.store(true, Ordering::Release);
        assert_eq!(super::auto::blocker(app.handle()), Some(Blocker::Locked));
    });
}

#[cfg(unix)]
#[test]
fn carpeta_sin_permiso_no_descarga_y_deja_el_boton_manual() {
    use std::os::unix::fs::PermissionsExt;
    tauri::async_runtime::block_on(async {
        let server = server("9.9.9");
        let app = mock_app(false);
        let fixture = Fixture::new(&server.base());
        let mode = |bits| fs::set_permissions(&fixture.root, fs::Permissions::from_mode(bits));
        mode(0o500).expect("read only");
        fixture.service.run_cycle(app.handle(), now_ms()).await;
        mode(0o700).expect("restore");
        let status = fixture.service.status().expect("status");
        assert_eq!(status.auto_blocked.as_deref(), Some("updater_not_writable"));
        assert_eq!(status.phase, UpdaterPhase::Available);
        assert!(status.can_install);
        assert_eq!(downloads(&server), 0);
    });
}

#[test]
fn sin_espacio_no_descarga_y_lo_dice() {
    tauri::async_runtime::block_on(async {
        let server = server("9.9.9");
        let app = mock_app(false);
        let mut fixture = Fixture::new(&server.base());
        fixture.service.auto.free_space = |_| Some(1024);
        fixture.service.run_cycle(app.handle(), now_ms()).await;
        let status = fixture.service.status().expect("status");
        assert_eq!(status.auto_blocked.as_deref(), Some("updater_no_space"));
        assert_eq!(status.phase, UpdaterPhase::Available);
        assert_eq!(downloads(&server), 0);
    });
}

#[test]
fn sin_red_reintenta_a_la_hora_tres_veces_y_luego_al_dia() {
    tauri::async_runtime::block_on(async {
        let app = mock_app(false);
        let fixture = Fixture::new("http://127.0.0.1:1");
        let mut now = now_ms();
        let hour = Duration::from_millis(HOUR);
        for expected in [hour, hour, hour, DAY] {
            let cycle = fixture.service.run_cycle(app.handle(), now).await;
            assert_eq!(cycle.wait, expected);
            now += expected.as_millis() as u64;
        }
    });
}

#[test]
fn abierta_mas_de_un_dia_vuelve_a_buscar_una_sola_vez() {
    tauri::async_runtime::block_on(async {
        let server = server("1.0.0");
        let app = mock_app(false);
        let fixture = Fixture::new(&server.base());
        let start = now_ms();
        fixture.service.run_cycle(app.handle(), start).await;
        let early = fixture.service.run_cycle(app.handle(), start + HOUR).await;
        assert_eq!(searches(&server), 1);
        assert!(early.wait > Duration::from_millis(22 * HOUR));
        fixture
            .service
            .run_cycle(app.handle(), start + 25 * HOUR)
            .await;
        assert_eq!(searches(&server), 2);
        // Igual o anterior: nunca se descarga.
        assert_eq!(downloads(&server), 0);
    });
}

#[test]
fn version_anterior_no_se_instala() {
    tauri::async_runtime::block_on(async {
        let server = server("0.9.0");
        let app = mock_app(false);
        let fixture = Fixture::new(&server.base());
        fixture.service.run_cycle(app.handle(), now_ms()).await;
        let status = fixture.service.status().expect("status");
        assert_eq!(status.phase, UpdaterPhase::UpToDate);
        assert_eq!(downloads(&server), 0);
    });
}

#[test]
fn pendiente_de_reiniciar_no_se_repite_ni_se_pisa() {
    tauri::async_runtime::block_on(async {
        let server = server("9.9.9");
        let app = mock_app(false);
        let fixture = Fixture::new(&server.base());
        fixture.service.lock_inner().expect("inner").phase = UpdaterPhase::Ready;
        fixture.service.run_cycle(app.handle(), now_ms()).await;
        let status = fixture.service.install(app.handle(), true).await;
        assert_eq!(status.phase, UpdaterPhase::Ready);
        let status = fixture.service.clear_token().expect("clear");
        assert_eq!(status.phase, UpdaterPhase::Ready);
        assert!(server.requests().is_empty());
        // Un aviso por versión, también tras reabrir.
        assert!(fixture.service.claim_notification("9.9.9"));
        assert!(!fixture.service.claim_notification("9.9.9"));
        assert_eq!(
            read_preferences(&fixture.prefs).notified_version.as_deref(),
            Some("9.9.9")
        );
    });
}

#[test]
fn df_posix_da_los_bytes_libres() {
    let text =
        "Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/d 100 40 60 40% /\n";
    assert_eq!(parse_df(text), Some(60 * 1024));
    assert_eq!(parse_df("sin datos"), None);
}

// Firma DE PRUEBA de una clave minisign desechable (privada ya borrada). Solo
// firma `falso.app.tar.gz`, un archivo inventado: no firma nada real y la app
// publicada no la acepta (este módulo es solo `#[cfg(test)]`).
pub(super) const TEST_ONLY_PUBKEY: &str = include_str!("../../tests/fixtures/updater/prueba.pub");
pub(super) const TEST_ONLY_SIGNATURE: &str =
    include_str!("../../tests/fixtures/updater/falso.app.tar.gz.sig");
pub(super) const FAKE_ARCHIVE: &[u8] =
    include_bytes!("../../tests/fixtures/updater/falso.app.tar.gz");

fn signed_server() -> TestServer {
    serve("9.9.9", TEST_ONLY_SIGNATURE, FAKE_ARCHIVE)
}

pub(super) fn fake_binary(fixture: &Fixture) -> Vec<u8> {
    fs::read(fixture.root.join("Fake.app/Contents/MacOS/whatsapp-app")).expect("binary")
}

/// Recorrido completo: busca, descarga, verifica y sustituye la app en disco sin
/// reiniciar; al volver a abrirla ya es la nueva.
#[cfg(target_os = "macos")]
#[test]
fn encendida_instala_en_disco_una_sola_vez_y_sin_reiniciar() {
    tauri::async_runtime::block_on(async {
        let server = signed_server();
        let app = mock_app(false);
        let mut fixture = Fixture::new(&server.base());
        fixture.service.pubkey = TEST_ONLY_PUBKEY.into();
        let start = now_ms();
        let cycle = fixture.service.run_cycle(app.handle(), start).await;
        assert_eq!(cycle.outcome, AutoOutcome::Installed("9.9.9".into()));
        assert_eq!(fake_binary(&fixture), b"nueva");
        let status = fixture.service.status().expect("status");
        assert_eq!(status.phase, UpdaterPhase::Ready);
        fixture
            .service
            .run_cycle(app.handle(), start + 25 * HOUR)
            .await;
        assert_eq!(downloads(&server), 1);
    });
}

#[test]
fn la_clave_real_rechaza_la_firma_de_prueba() {
    tauri::async_runtime::block_on(async {
        let server = signed_server();
        let app = mock_app(false);
        let mut fixture = Fixture::new(&server.base());
        let real = configured_pubkey(app.handle());
        assert_ne!(real, TEST_ONLY_PUBKEY);
        fixture.service.pubkey = real;
        let cycle = fixture.service.run_cycle(app.handle(), now_ms()).await;
        assert_eq!(
            cycle.outcome,
            AutoOutcome::Failed("updater_invalid_signature".into())
        );
        assert_eq!(fake_binary(&fixture), b"anterior");
    });
}
