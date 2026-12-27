//! Clave de datos: llavero falso, carpetas temporales y claves sintéticas.
//! Nunca se toca el llavero del sistema.
use super::*;
use std::{
    fs,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
};

#[derive(Default)]
struct FakeState {
    value: Option<String>,
    reads: usize,
    writes: Vec<String>,
    read_down: bool,
    write_fails: bool,
    /// Lo que devuelve la relectura tras guardar, si no es lo guardado.
    reread: Option<Result<Option<String>, ()>>,
}

#[derive(Default)]
struct FakeStore(Mutex<FakeState>);

impl FakeStore {
    fn with(value: &str) -> Self {
        let store = Self::default();
        store.0.lock().unwrap().value = Some(value.into());
        store
    }
    fn writes(&self) -> Vec<String> {
        self.0.lock().unwrap().writes.clone()
    }
}

impl KeyStore for FakeStore {
    fn read(&self) -> Result<Option<String>, KeyStoreError> {
        let mut state = self.0.lock().unwrap();
        state.reads += 1;
        if state.read_down {
            return Err(KeyStoreError);
        }
        if !state.writes.is_empty() {
            if let Some(reread) = state.reread.clone() {
                return reread.map_err(|()| KeyStoreError);
            }
        }
        Ok(state.value.clone())
    }
    fn write(&self, value: &str) -> Result<(), KeyStoreError> {
        let mut state = self.0.lock().unwrap();
        if state.write_fails {
            return Err(KeyStoreError);
        }
        state.writes.push(value.into());
        state.value = Some(value.into());
        Ok(())
    }
}

struct TempDir(PathBuf);

impl TempDir {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!("kiub-data-key-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&path).unwrap();
        Self(path)
    }
    fn path(&self) -> &Path {
        &self.0
    }
    fn put(&self, name: &str, data: &[u8]) {
        fs::write(self.0.join(name), data).unwrap();
    }
    fn contents(&self) -> Vec<(String, Vec<u8>)> {
        let mut files: Vec<_> = fs::read_dir(&self.0)
            .unwrap()
            .map(|entry| {
                let entry = entry.unwrap();
                let name = entry.file_name().to_string_lossy().into_owned();
                (name, fs::read(entry.path()).unwrap())
            })
            .collect();
        files.sort();
        files
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

const PLAIN: &[u8] = b"SQLite format 3\0datos sinteticos";
const ENCRYPTED: &[u8] = &[0xA7; 4096];
/// 32 bytes imprimibles para poder buscarlos en argumentos y entorno.
const KNOWN: &[u8; 32] = b"Clave-Sintetica-De-Prueba-123456";
const ALPHABET: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

fn base64(data: &[u8]) -> String {
    let mut out = String::new();
    for chunk in data.chunks(3) {
        let n = chunk
            .iter()
            .enumerate()
            .fold(0u32, |n, (i, &b)| n | u32::from(b) << (16 - 8 * i));
        for i in 0..4 {
            if i <= chunk.len() {
                out.push(ALPHABET[(n >> (18 - 6 * i) & 63) as usize] as char);
            } else {
                out.push('=');
            }
        }
    }
    out
}

fn hex(data: &[u8]) -> String {
    data.iter().map(|b| format!("{b:02x}")).collect()
}

/// `DataKey` no implementa `Debug`: los resultados se examinan con `match`.
fn expect_key(result: Result<DataKey, DataKeyError>) -> DataKey {
    match result {
        Ok(key) => key,
        Err(error) => panic!("se esperaba una clave: {}", error.code()),
    }
}

fn expect_code(result: Result<DataKey, DataKeyError>, code: &str) {
    match result {
        Ok(_) => panic!("se esperaba el error {code}"),
        Err(error) => assert_eq!(error.code(), code),
    }
}

#[test]
fn an_existing_valid_key_is_used_without_writing() {
    let dir = TempDir::new();
    dir.put("chats.db", ENCRYPTED);
    let store = FakeStore::with(&base64(KNOWN));
    let key = expect_key(load(&store, dir.path()));
    assert!(key.as_bytes() == KNOWN, "la clave no es la guardada");
    assert!(store.writes().is_empty());
}

#[test]
fn a_missing_key_is_created_saved_and_reread_when_nothing_is_encrypted() {
    let legacy: [&[(&str, &[u8])]; 3] = [
        &[],
        &[("session.db", PLAIN), ("chats.db", PLAIN)],
        &[("session.db", b""), ("chats.db", b"")],
    ];
    let mut created = Vec::new();
    for files in legacy {
        let dir = TempDir::new();
        for (name, data) in files {
            dir.put(name, data);
        }
        let before = dir.contents();
        let store = FakeStore::default();
        let key = expect_key(load(&store, dir.path()));
        let writes = store.writes();
        assert_eq!(writes.len(), 1, "se guarda una sola vez");
        assert_eq!(
            writes[0].trim_end_matches('='),
            base64(key.as_bytes()).trim_end_matches('='),
            "se guarda en base64 la misma clave que se usa"
        );
        assert!(
            store.0.lock().unwrap().reads >= 2,
            "no releyó la clave antes de usarla"
        );
        assert!(key.as_bytes() != &[0; 32]);
        assert!(dir.contents() == before, "load no toca los datos");
        created.push(*key.as_bytes());
    }
    assert!(
        created[0] != created[1] && created[1] != created[2],
        "la clave no es aleatoria"
    );
}

#[test]
fn a_missing_key_with_an_encrypted_database_is_key_missing() {
    let cases: [&[(&str, &[u8])]; 5] = [
        &[("session.db", ENCRYPTED)],
        &[("chats.db", ENCRYPTED)],
        &[("session.db", ENCRYPTED), ("chats.db", ENCRYPTED)],
        &[("session.db", PLAIN), ("chats.db", ENCRYPTED)],
        // Con contenido pero más corta que la cabecera de SQLite.
        &[("session.db", b"abc")],
    ];
    for files in cases {
        let dir = TempDir::new();
        for (name, data) in files {
            dir.put(name, data);
        }
        let before = dir.contents();
        let store = FakeStore::default();
        expect_code(load(&store, dir.path()), "key_missing");
        assert!(store.writes().is_empty(), "no se crea otra clave");
        assert!(dir.contents() == before);
    }
}

#[test]
fn a_keyring_that_is_down_writes_nothing_and_works_when_it_answers() {
    let dir = TempDir::new();
    dir.put("chats.db", ENCRYPTED);
    let store = FakeStore::with(&base64(KNOWN));
    store.0.lock().unwrap().read_down = true;
    expect_code(load(&store, dir.path()), "keyring_unavailable");
    assert!(store.writes().is_empty());
    store.0.lock().unwrap().read_down = false;
    assert!(expect_key(load(&store, dir.path())).as_bytes() == KNOWN);
    assert!(store.writes().is_empty());
}

#[test]
fn a_keyring_that_is_down_on_first_run_creates_nothing() {
    let dir = TempDir::new();
    let store = FakeStore::default();
    store.0.lock().unwrap().read_down = true;
    expect_code(load(&store, dir.path()), "keyring_unavailable");
    assert!(store.writes().is_empty());
    assert!(dir.contents().is_empty());
}

#[test]
fn a_failed_save_never_yields_a_key() {
    let dir = TempDir::new();
    let store = FakeStore::default();
    store.0.lock().unwrap().write_fails = true;
    expect_code(load(&store, dir.path()), "keyring_unavailable");
    assert!(dir.contents().is_empty());
}

#[test]
fn a_reread_that_differs_never_yields_a_key() {
    for reread in [Ok(Some(base64(&[9; 32]))), Ok(None), Err(())] {
        let dir = TempDir::new();
        let store = FakeStore::default();
        store.0.lock().unwrap().reread = Some(reread);
        expect_code(load(&store, dir.path()), "keyring_unavailable");
        assert!(dir.contents().is_empty());
    }
}

#[test]
fn a_stored_value_that_is_not_32_bytes_is_key_invalid_and_is_kept() {
    let values = [
        String::new(),
        "no es base64 !!".into(),
        base64(&[1; 16]),
        base64(&[1; 31]),
        base64(&[1; 33]),
    ];
    for value in values {
        let dir = TempDir::new();
        let store = FakeStore::with(&value);
        expect_code(load(&store, dir.path()), "key_invalid");
        assert!(store.writes().is_empty(), "no se pisa el valor guardado");
    }
}

#[test]
fn error_codes_are_stable() {
    assert_eq!(DataKeyError::KeyMissing.code(), "key_missing");
    assert_eq!(
        DataKeyError::KeyringUnavailable.code(),
        "keyring_unavailable"
    );
    assert_eq!(DataKeyError::KeyInvalid.code(), "key_invalid");
}

#[test]
fn only_busy_and_other_are_retried_automatically() {
    for code in ["busy", "other"] {
        assert!(retries_automatically(code), "{code}");
    }
    for code in [
        "key",
        "key_error",
        "key_missing",
        "key_invalid",
        "keyring_unavailable",
        "no_space",
        "corrupt",
        "conflict",
    ] {
        assert!(!retries_automatically(code), "{code}");
    }
}

/// Deja de compilar si `DataKey` pasa a poder imprimirse.
#[test]
fn the_key_cannot_be_printed() {
    trait NotDebug<A> {
        fn check() {}
    }
    impl<T: ?Sized> NotDebug<()> for T {}
    impl<T: ?Sized + std::fmt::Debug> NotDebug<u8> for T {}
    trait NotDisplay<A> {
        fn check() {}
    }
    impl<T: ?Sized> NotDisplay<()> for T {}
    impl<T: ?Sized + std::fmt::Display> NotDisplay<u8> for T {}
    <DataKey as NotDebug<_>>::check();
    <DataKey as NotDisplay<_>>::check();
}

fn known_key() -> DataKey {
    let dir = TempDir::new();
    expect_key(load(&FakeStore::with(&base64(KNOWN)), dir.path()))
}

/// Imprime argumentos, entorno y, tras `--`, todo lo que llegue por la tubería.
/// `od` solo termina con fin de datos.
fn reader(then: &str) -> Command {
    let mut command = Command::new("/bin/sh");
    command
        .arg("-c")
        .arg(format!(
            "printf '%s\\n' \"$@\"; env; echo --; od -An -v -tx1 \"/dev/fd/$2\"; {then}"
        ))
        .arg("sh")
        .stdin(Stdio::null())
        .stdout(Stdio::piped());
    command
}

fn delivered(output: &[u8]) -> (String, String) {
    let text = String::from_utf8_lossy(output).into_owned();
    let (before, after) = text.split_once("\n--\n").expect("sin separador");
    let bytes = after.split_whitespace().collect();
    (before.to_owned(), bytes)
}

#[test]
fn the_pipe_delivers_32_bytes_and_end_of_data() {
    let key = known_key();
    let mut command = reader("true");
    let child = spawn_with_key(&mut command, &key).unwrap();
    let output = child.wait_with_output().unwrap();
    assert!(output.status.success());
    let (arguments_and_env, received) = delivered(&output.stdout);
    assert_eq!(received, hex(KNOWN));
    let mut lines = arguments_and_env.lines();
    assert_eq!(lines.next(), Some("--key-fd"));
    let fd: i32 = lines.next().unwrap().parse().expect("descriptor numérico");
    assert!(fd > 2, "no puede usar la entrada o las salidas estándar");
    for secret in [
        String::from_utf8(KNOWN.to_vec()).unwrap(),
        hex(KNOWN),
        base64(KNOWN).trim_end_matches('=').to_owned(),
    ] {
        assert!(
            !arguments_and_env.contains(&secret),
            "la clave está en los argumentos o el entorno"
        );
    }
}

/// Informe de tuberías heredadas: `(descriptor, "dispositivo:inodo")` por cada
/// descriptor no estándar que sea una tubería vista desde un proceso hijo.
fn inherited_pipe_report() -> Vec<(u32, String)> {
    let stat = if cfg!(target_os = "macos") {
        "stat -f '%d:%i'"
    } else {
        "stat -L -c '%d:%i'"
    };
    let output = Command::new("/bin/sh")
        .arg("-c")
        .arg(format!(
            "i=3; while [ $i -le 200 ]; do if [ -p /dev/fd/$i ]; then echo \"$i $({stat} /dev/fd/$i)\"; fi; i=$((i+1)); done; true"
        ))
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .output()
        .unwrap();
    String::from_utf8_lossy(&output.stdout)
        .lines()
        .filter_map(|line| {
            let (fd, identity) = line.split_once(' ')?;
            Some((fd.parse().ok()?, identity.to_owned()))
        })
        .collect()
}

/// Como `reader`, pero imprime antes la identidad `dispositivo:inodo` de la tubería de la clave.
fn identified_reader(then: &str) -> Command {
    let stat = if cfg!(target_os = "macos") {
        "stat -f '%d:%i'"
    } else {
        "stat -L -c '%d:%i'"
    };
    let mut command = Command::new("/bin/sh");
    command
        .arg("-c")
        .arg(format!(
            "printf 'pipe %s\\n' \"$({stat} /dev/fd/$2)\"; printf '%s\\n' \"$@\"; env; echo --; od -An -v -tx1 \"/dev/fd/$2\"; {then}"
        ))
        .arg("sh")
        .stdin(Stdio::null())
        .stdout(Stdio::piped());
    command
}

fn identified_delivery(output: &[u8]) -> (String, String, String) {
    let text = String::from_utf8_lossy(output).into_owned();
    let (identity, rest) = text.split_once('\n').expect("sin identidad de tubería");
    let identity = identity
        .strip_prefix("pipe ")
        .expect("identidad de tubería con formato inesperado")
        .to_owned();
    let (arguments_and_env, received) = delivered(rest.as_bytes());
    (identity, arguments_and_env, received)
}

#[test]
fn another_process_started_meanwhile_does_not_inherit_the_pipe() {
    let key = known_key();
    // Base tomada antes de crear la clave: tuberías que el proceso de pruebas ya
    // heredó del lanzador (por ejemplo, del runner de CI) y que no son fugas.
    let baseline = inherited_pipe_report();
    let done = AtomicBool::new(false);
    let mut key_pipes = Vec::new();
    let observed = std::thread::scope(|scope| {
        let probe = scope.spawn(|| {
            let mut seen = Vec::new();
            while !done.load(Ordering::Acquire) {
                seen.extend(inherited_pipe_report());
            }
            seen
        });

        // El hijo con clave sigue vivo mientras se lanza el otro.
        let mut command = identified_reader("sleep 1");
        let child = spawn_with_key(&mut command, &key).unwrap();
        let output = child.wait_with_output().unwrap();
        assert!(output.status.success());
        let (pipe_id, arguments_and_env, received) = identified_delivery(&output.stdout);
        let mut lines = arguments_and_env.lines();
        assert_eq!(lines.next(), Some("--key-fd"));
        let fd: i32 = lines.next().unwrap().parse().expect("descriptor numérico");
        assert!(fd > 2, "no puede usar la entrada o las salidas estándar");
        assert_eq!(received, hex(KNOWN));
        key_pipes.push(pipe_id);

        // Lanzamientos a la vez que la entrega.
        for _ in 0..50 {
            let mut command = identified_reader("true");
            let child = spawn_with_key(&mut command, &key).unwrap();
            let output = child.wait_with_output().unwrap();
            assert!(output.status.success());
            let (pipe_id, _, received) = identified_delivery(&output.stdout);
            assert_eq!(received, hex(KNOWN));
            key_pipes.push(pipe_id);
        }
        done.store(true, Ordering::Release);
        probe.join().unwrap()
    });

    // Descontar solo los descriptores que ya eran heredables antes de crear la clave.
    let nuevas: Vec<_> = observed
        .into_iter()
        .filter(|entry| !baseline.contains(entry))
        .collect();
    let leaked: Vec<_> = nuevas
        .iter()
        .filter(|entry| key_pipes.contains(&entry.1))
        .collect();
    assert!(
        leaked.is_empty(),
        "otro proceso heredó la tubería de la clave: {leaked:?}"
    );
    assert!(
        nuevas.is_empty(),
        "otro proceso heredó una tubería nueva: {nuevas:?}"
    );
}
