//! C5/C6 en Rust: estado, restauración, «Abrir sin copia» y borrado. Datos inventados.
use super::*;
use std::{
    fs,
    os::unix::fs::{symlink, PermissionsExt},
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        mpsc::{channel, Receiver, Sender},
        Arc, Mutex,
    },
    thread,
    time::Duration,
};

const ACCOUNT: &str = "cuenta-inventada-a";

struct Temp(PathBuf);

impl Temp {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!("kiub-backup-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(path.join("wa")).unwrap();
        Self(path)
    }
    fn wa(&self) -> PathBuf {
        self.0.join("wa")
    }
}

impl Drop for Temp {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// Canales para dejar la confirmación abierta: avisa al entrar y espera respuesta.
type Gate = (Sender<()>, Receiver<bool>);

#[derive(Default)]
struct Env {
    dir: PathBuf,
    locked: AtomicBool,
    accept: AtomicBool,
    code: Mutex<Option<String>>,
    confirms: AtomicUsize,
    restarts: AtomicUsize,
    gate: Mutex<Option<Gate>>,
}

impl BackupEnv for Env {
    fn data_dir(&self) -> PathBuf {
        self.dir.clone()
    }
    fn locked(&self) -> bool {
        self.locked.load(Ordering::SeqCst)
    }
    fn confirm(&self, _prompt: Prompt) -> bool {
        self.confirms.fetch_add(1, Ordering::SeqCst);
        let gate = self.gate.lock().unwrap().take();
        match gate {
            Some((entered, answer)) => {
                entered.send(()).unwrap();
                answer.recv_timeout(Duration::from_secs(5)).unwrap_or(false)
            }
            None => self.accept.load(Ordering::SeqCst),
        }
    }
    fn storage_code(&self) -> Option<String> {
        self.code.lock().unwrap().clone()
    }
    fn restart(&self) {
        self.restarts.fetch_add(1, Ordering::SeqCst);
    }
}

fn env(temp: &Temp) -> Env {
    Env {
        dir: temp.wa(),
        accept: AtomicBool::new(true),
        ..Env::default()
    }
}

fn info(bytes: u64, generation: u32, account: &str) -> String {
    format!(
        r#"{{"created_at":1790000000,"generation":{generation},"bytes":{bytes},"account":"{account}"}}"#
    )
}

/// Copia válida de la cuenta actual, con 9 bytes.
fn with_copy(temp: &Temp) {
    let copy = temp.wa().join("copia");
    fs::create_dir_all(&copy).unwrap();
    fs::write(copy.join("chats.db"), b"inventada").unwrap();
    fs::write(copy.join("info.json"), info(9, 2, ACCOUNT)).unwrap();
    fs::write(temp.wa().join("cuenta-actual"), ACCOUNT).unwrap();
}

fn status(temp: &Temp) -> Result<Option<BackupStatus>, BackupError> {
    ChatBackup.status(&env(temp))
}

fn assert_private_marker(path: &Path) {
    let meta = fs::symlink_metadata(path).unwrap();
    assert!(meta.file_type().is_file(), "no es un archivo regular");
    assert_eq!(meta.len(), 0);
    assert_eq!(meta.permissions().mode() & 0o777, 0o600);
}

#[test]
fn status_solo_fecha_y_tamano() {
    let temp = Temp::new();
    with_copy(&temp);
    let found = status(&temp).expect("status").expect("hay copia");
    assert_eq!(
        serde_json::to_value(&found).unwrap(),
        serde_json::json!({"created_at": 1790000000_i64, "bytes": 9})
    );
}

#[test]
fn status_null_si_la_copia_no_vale_o_es_de_otra_cuenta() {
    type Spoil = fn(&Path);
    let cases: [(&str, Spoil); 9] = [
        ("sin copia", |wa| {
            fs::remove_dir_all(wa.join("copia")).unwrap()
        }),
        ("otra cuenta", |wa| {
            fs::write(wa.join("cuenta-actual"), "cuenta-inventada-b").unwrap()
        }),
        ("sin cuenta-actual", |wa| {
            fs::remove_file(wa.join("cuenta-actual")).unwrap()
        }),
        ("sin account", |wa| {
            let raw = r#"{"created_at":1,"generation":2,"bytes":9}"#;
            fs::write(wa.join("copia/info.json"), raw).unwrap()
        }),
        ("account vacío", |wa| {
            fs::write(wa.join("copia/info.json"), info(9, 2, "")).unwrap();
            fs::write(wa.join("cuenta-actual"), "").unwrap()
        }),
        ("tamaño distinto", |wa| {
            fs::write(wa.join("copia/info.json"), info(8, 2, ACCOUNT)).unwrap()
        }),
        ("generación cero", |wa| {
            fs::write(wa.join("copia/info.json"), info(9, 0, ACCOUNT)).unwrap()
        }),
        ("info ilegible", |wa| {
            fs::write(wa.join("copia/info.json"), "{").unwrap()
        }),
        ("copia es un enlace", |wa| {
            fs::rename(wa.join("copia"), wa.join("fuera")).unwrap();
            symlink(wa.join("fuera"), wa.join("copia")).unwrap()
        }),
    ];
    for (name, spoil) in cases {
        let temp = Temp::new();
        with_copy(&temp);
        spoil(&temp.wa());
        assert_eq!(status(&temp), Ok(None), "{name}");
    }
}

#[test]
fn status_bloqueada_se_rechaza() {
    let temp = Temp::new();
    with_copy(&temp);
    let env = env(&temp);
    env.locked.store(true, Ordering::SeqCst);
    assert_eq!(ChatBackup.status(&env), Err(BackupError::Locked));
}

#[test]
fn restore_aceptada_crea_la_peticion_y_reinicia_una_vez() {
    let temp = Temp::new();
    with_copy(&temp);
    let env = env(&temp);
    let backup = ChatBackup;
    assert_eq!(backup.restore(&env), Ok(()));
    assert_private_marker(&temp.wa().join("copia/restaurar"));
    // Son dos acciones seguidas y confirmadas, no simultáneas.
    let _ = backup.restore(&env);
    assert_eq!(env.restarts.load(Ordering::SeqCst), 2);
}

#[test]
fn restore_bloqueada_ni_pregunta_ni_crea() {
    let temp = Temp::new();
    with_copy(&temp);
    let env = env(&temp);
    env.locked.store(true, Ordering::SeqCst);
    assert_eq!(ChatBackup.restore(&env), Err(BackupError::Locked));
    assert_eq!(env.confirms.load(Ordering::SeqCst), 0);
    assert_eq!(env.restarts.load(Ordering::SeqCst), 0);
    assert!(!temp.wa().join("copia/restaurar").exists());
}

#[test]
fn restore_cancelada_no_crea_ni_reinicia() {
    let temp = Temp::new();
    with_copy(&temp);
    let env = env(&temp);
    env.accept.store(false, Ordering::SeqCst);
    assert_eq!(ChatBackup.restore(&env), Err(BackupError::Cancelled));
    assert_eq!(env.confirms.load(Ordering::SeqCst), 1);
    assert_eq!(env.restarts.load(Ordering::SeqCst), 0);
    assert!(!temp.wa().join("copia/restaurar").exists());
}

#[test]
fn restore_sin_copia_valida_no_crea_nada() {
    let temp = Temp::new();
    let env = env(&temp);
    assert_eq!(ChatBackup.restore(&env), Err(BackupError::Unavailable));
    assert_eq!(env.restarts.load(Ordering::SeqCst), 0);
    assert!(!temp.wa().join("copia").exists());

    with_copy(&temp);
    fs::write(temp.wa().join("cuenta-actual"), "cuenta-inventada-b").unwrap();
    assert_eq!(ChatBackup.restore(&env), Err(BackupError::Unavailable));
    assert!(!temp.wa().join("copia/restaurar").exists());
}

#[test]
fn restore_no_sigue_un_enlace_en_la_peticion() {
    let temp = Temp::new();
    with_copy(&temp);
    let outside = temp.0.join("ajeno");
    fs::write(&outside, "intacto").unwrap();
    symlink(&outside, temp.wa().join("copia/restaurar")).unwrap();
    let env = env(&temp);
    assert_eq!(ChatBackup.restore(&env), Err(BackupError::Failed));
    assert_eq!(env.restarts.load(Ordering::SeqCst), 0);
    assert_eq!(fs::read_to_string(&outside).unwrap(), "intacto");
}

type Action = fn(&ChatBackup, &dyn BackupEnv) -> Result<(), BackupError>;

/// Con el diálogo abierto, ejecuta `meanwhile` y luego acepta.
fn while_confirming(
    action: Action,
    env: Arc<Env>,
    meanwhile: impl FnOnce(&ChatBackup, &Env),
) -> Result<(), BackupError> {
    let (entered_send, entered) = channel();
    let (answer, answer_receive) = channel();
    *env.gate.lock().unwrap() = Some((entered_send, answer_receive));
    let backup = Arc::new(ChatBackup);
    let (worker_backup, worker_env) = (backup.clone(), env.clone());
    let worker = thread::spawn(move || action(&worker_backup, worker_env.as_ref()));
    entered
        .recv_timeout(Duration::from_secs(2))
        .expect("no se pidió confirmación");
    meanwhile(&backup, &env);
    answer.send(true).unwrap();
    worker.join().unwrap()
}

fn restore(backup: &ChatBackup, env: &dyn BackupEnv) -> Result<(), BackupError> {
    backup.restore(env)
}

fn skip(backup: &ChatBackup, env: &dyn BackupEnv) -> Result<(), BackupError> {
    backup.skip(env)
}

fn stopped(temp: &Temp, code: &str) -> Env {
    let env = env(temp);
    *env.code.lock().unwrap() = Some(code.into());
    env
}

#[test]
fn bloquear_con_el_dialogo_abierto_cancela() {
    let cases: [(Action, &str); 2] = [(restore, "copia/restaurar"), (skip, "copia/sin-copia")];
    for (action, marker) in cases {
        let temp = Temp::new();
        with_copy(&temp);
        let env = Arc::new(stopped(&temp, "backup_failed"));
        let result = while_confirming(action, env.clone(), |_, env| {
            env.locked.store(true, Ordering::SeqCst)
        });
        assert_eq!(result, Err(BackupError::Locked), "{marker}");
        assert!(!temp.wa().join(marker).exists(), "{marker}");
        assert_eq!(env.restarts.load(Ordering::SeqCst), 0);
    }
}

#[test]
fn una_segunda_llamada_con_el_dialogo_abierto_no_pregunta_ni_reinicia() {
    for action in [restore as Action, skip as Action] {
        let temp = Temp::new();
        with_copy(&temp);
        let env = Arc::new(stopped(&temp, "no_space"));
        let result = while_confirming(action, env.clone(), |backup, env| {
            let _ = action(backup, env);
        });
        assert_eq!(result, Ok(()));
        assert_eq!(env.confirms.load(Ordering::SeqCst), 1);
        assert_eq!(env.restarts.load(Ordering::SeqCst), 1);
    }
}

#[test]
fn skip_solo_con_backup_failed_o_no_space() {
    for code in ["backup_failed", "no_space"] {
        let temp = Temp::new();
        let env = stopped(&temp, code);
        assert_eq!(ChatBackup.skip(&env), Ok(()), "{code}");
        assert_private_marker(&temp.wa().join("copia/sin-copia"));
        let dir = fs::metadata(temp.wa().join("copia")).unwrap();
        assert_eq!(dir.permissions().mode() & 0o777, 0o700);
        assert_eq!(env.restarts.load(Ordering::SeqCst), 1);
    }
    let others = ["corrupt", "key", "key_missing", "conflict", "busy", "other"];
    for code in others.map(Some).into_iter().chain([None]) {
        let temp = Temp::new();
        let env = env(&temp);
        *env.code.lock().unwrap() = code.map(str::to_owned);
        assert_eq!(
            ChatBackup.skip(&env),
            Err(BackupError::Unavailable),
            "{code:?}"
        );
        assert_eq!(env.confirms.load(Ordering::SeqCst), 0, "{code:?}");
        assert!(!temp.wa().join("copia/sin-copia").exists());
    }
}

#[test]
fn skip_bloqueada_o_cancelada_no_crea_nada() {
    for (locked, expected) in [(true, BackupError::Locked), (false, BackupError::Cancelled)] {
        let temp = Temp::new();
        let env = stopped(&temp, "backup_failed");
        env.locked.store(locked, Ordering::SeqCst);
        env.accept.store(false, Ordering::SeqCst);
        assert_eq!(ChatBackup.skip(&env), Err(expected));
        assert_eq!(env.restarts.load(Ordering::SeqCst), 0);
        assert!(!temp.wa().join("copia/sin-copia").exists());
    }
}

#[test]
fn skip_no_sigue_enlaces() {
    for link in ["copia/sin-copia", "copia"] {
        let temp = Temp::new();
        let outside = temp.0.join("fuera");
        fs::create_dir_all(&outside).unwrap();
        fs::write(outside.join("ajeno"), "intacto").unwrap();
        if link == "copia" {
            symlink(&outside, temp.wa().join(link)).unwrap();
        } else {
            fs::create_dir_all(temp.wa().join("copia")).unwrap();
            symlink(outside.join("ajeno"), temp.wa().join(link)).unwrap();
        }
        let env = stopped(&temp, "backup_failed");
        assert_eq!(ChatBackup.skip(&env), Err(BackupError::Failed), "{link}");
        assert_eq!(env.restarts.load(Ordering::SeqCst), 0);
        assert_eq!(
            fs::read_to_string(outside.join("ajeno")).unwrap(),
            "intacto"
        );
        assert!(!outside.join("sin-copia").exists());
    }
}

#[test]
fn las_confirmaciones_avisan_de_lo_que_se_pierde() {
    let restore = prompt_text(Prompt::Restore).to_lowercase();
    for word in ["después", "vaciados", "borrados"] {
        assert!(restore.contains(word), "restaurar no dice «{word}»");
    }
    let skip = prompt_text(Prompt::Skip).to_lowercase();
    assert!(skip.contains("sin copia de seguridad"), "{skip}");
}

#[test]
fn purge_borra_copias_temporal_y_cuenta_sin_tocar_lo_demas() {
    let temp = Temp::new();
    with_copy(&temp);
    let wa = temp.wa();
    let aside = wa.join("antes-de-restaurar-20260101T000000Z");
    fs::create_dir_all(&aside).unwrap();
    fs::write(aside.join("chats.db"), "x").unwrap();
    let removed = [
        "chats.db.restaurando",
        "chats.db.restaurando-wal",
        "chats.db.restaurando-shm",
        "chats.db.restaurando-journal",
    ];
    let kept = [
        "chats.db",
        "chats.db-wal",
        "session.db",
        "data-generation",
        "nota",
    ];
    for name in removed.iter().chain(&kept) {
        fs::write(wa.join(name), "x").unwrap();
    }
    let outside = temp.0.join("fuera");
    fs::create_dir_all(&outside).unwrap();
    fs::write(outside.join("ajeno"), "intacto").unwrap();
    symlink(&outside, wa.join("antes-de-restaurar-enlace")).unwrap();

    assert_eq!(purge_copies(&wa), Ok(()));
    assert_eq!(purge_copies(&wa), Ok(()), "repetirlo no falla");
    let gone = ["copia", "cuenta-actual", "antes-de-restaurar-enlace"];
    for name in gone.iter().chain(&removed) {
        assert!(fs::symlink_metadata(wa.join(name)).is_err(), "quedó {name}");
    }
    assert!(!aside.exists());
    for name in kept {
        assert!(wa.join(name).exists(), "se borró {name}");
    }
    assert!(
        outside.join("ajeno").exists(),
        "se borró a través del enlace"
    );
}

#[test]
fn el_cierre_borra_las_copias_antes_de_pedirlo_aunque_el_sidecar_no_responda() {
    let temp = Temp::new();
    with_copy(&temp);
    let wa = temp.wa();
    let (purged, logout) = purge_then(&wa, || {
        let gone = !wa.join("copia").exists() && !wa.join("cuenta-actual").exists();
        (gone, Err::<(), &str>("sin respuesta"))
    });
    assert_eq!(logout, (true, Err("sin respuesta")));
    assert_eq!(purged, Ok(()));
}
