//! Arnés del supervisor real: almacén falso, proceso de prueba y eventos anotados.
//! Nunca toca el llavero, los datos reales ni abre la app.
use super::{SupervisorDeps, SupervisorHost, WaBridge};
use crate::services::data_key::{KeyStore, KeyStoreError};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::{
    fs,
    path::PathBuf,
    process::Command,
    sync::{
        atomic::{AtomicUsize, Ordering},
        Arc, Condvar, Mutex,
    },
    thread,
    time::{Duration, Instant},
};

pub const KNOWN: &[u8; 32] = b"Clave-Sintetica-De-Prueba-123456";

#[derive(Default)]
pub struct Store {
    pub value: Mutex<Option<String>>,
    pub reads: AtomicUsize,
    pub writes: AtomicUsize,
    pub down: Mutex<bool>,
    /// Mientras sea true, `read` no vuelve (llavero con un diálogo abierto).
    pub blocked: Mutex<bool>,
    pub unblocked: Condvar,
}

impl Store {
    pub fn known() -> Arc<Self> {
        Arc::new(Self {
            value: Mutex::new(Some(STANDARD.encode(KNOWN))),
            ..Self::default()
        })
    }
}

impl KeyStore for Store {
    fn read(&self) -> Result<Option<String>, KeyStoreError> {
        self.reads.fetch_add(1, Ordering::SeqCst);
        let mut blocked = self.blocked.lock().unwrap();
        while *blocked {
            blocked = self.unblocked.wait(blocked).unwrap();
        }
        if *self.down.lock().unwrap() {
            return Err(KeyStoreError);
        }
        Ok(self.value.lock().unwrap().clone())
    }
    fn write(&self, value: &str) -> Result<(), KeyStoreError> {
        self.writes.fetch_add(1, Ordering::SeqCst);
        *self.value.lock().unwrap() = Some(value.to_owned());
        Ok(())
    }
}

#[derive(Default)]
pub struct Host(pub Mutex<Vec<(String, Value)>>);

impl SupervisorHost for Host {
    fn emit(&self, topic: &str, payload: Value) {
        self.0.lock().unwrap().push((topic.to_owned(), payload));
    }
}

pub struct Temp(pub PathBuf);

impl Temp {
    pub fn new() -> Self {
        let path = std::env::temp_dir().join(format!("kiub-supervisor-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&path).unwrap();
        Self(path)
    }
}

impl Drop for Temp {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// Sidecar de mentira. `$SCEN/mode` decide qué hace cada arranque.
const FAKE: &str = r#"
SCEN="$1"; shift
while [ $# -gt 0 ]; do [ "$1" = --key-fd ] && fd="$2"; shift; done
od -An -v -tx1 "/dev/fd/$fd" | tr -d ' \n' > "$SCEN/key"
echo x >> "$SCEN/launches"
read -r mode code delay < "$SCEN/mode"
state() { printf '{"v":1,"event":"storage_state","data":%s}\n' "$1"; }
if [ "$mode" = error ]; then
  sleep "$delay"
  state "{\"phase\":\"error\",\"code\":\"$code\"}"
  exit 1
fi
case "$mode" in
  silent) exit 1 ;;
  early) printf '{"v":1,"event":"state","data":{"state":"connecting"}}\n'; sleep 1; exit 1 ;;
  badphase) state '{"phase":"raro"}'; sleep 1; exit 1 ;;
  badcode) state '{"phase":"error","code":"raro"}'; sleep 1; exit 1 ;;
esac
state '{"phase":"migrating"}'
sleep 0.3
state '{"phase":"ready"}'
while read -r line; do
  case "$line" in
    *'"cmd":"shutdown"'*) exit 0 ;;
    *'"cmd":"logout"'*)
      id=$(printf '%s' "$line" | sed -n 's/.*"id":"\([^"]*\)".*/\1/p')
      : > "$SCEN/logout_started"
      sleep "$delay"
      : > "$SCEN/logout_done"
      printf '{"v":1,"id":"%s","ok":true,"data":{}}\n' "$id" ;;
  esac
done
"#;

pub struct Rig {
    pub bridge: Arc<WaBridge>,
    pub store: Arc<Store>,
    pub host: Arc<Host>,
    pub dir: Temp,
    /// Veces que el supervisor pidió la orden para lanzar el proceso.
    pub commands: Arc<AtomicUsize>,
    worker: Option<thread::JoinHandle<()>>,
}

impl Rig {
    pub fn data(&self) -> PathBuf {
        self.dir.0.join("data")
    }
    /// `ready - LOGOUT_SECONDS`, `error CODE DELAY_SECONDS` o `silent|early|badphase|badcode - 0`.
    pub fn mode(&self, mode: &str) {
        fs::write(self.dir.0.join("mode"), format!("{mode}\n")).unwrap();
    }
    pub fn new(mode: &str, store: Arc<Store>) -> Self {
        let dir = Temp::new();
        fs::create_dir_all(dir.0.join("data")).unwrap();
        let script = dir.0.join("fake.sh");
        fs::write(&script, FAKE).unwrap();
        fs::write(dir.0.join("mode"), format!("{mode}\n")).unwrap();
        let scen = dir.0.clone();
        Self::with_command(dir, store, move || {
            let mut command = Command::new("/bin/sh");
            command.arg(&script).arg(&scen);
            command
        })
    }
    pub fn with_command(
        dir: Temp,
        store: Arc<Store>,
        build: impl Fn() -> Command + Send + Sync + 'static,
    ) -> Self {
        let host = Arc::new(Host::default());
        let commands = Arc::new(AtomicUsize::new(0));
        let counter = commands.clone();
        let deps = SupervisorDeps {
            store: store.clone(),
            command: Box::new(move || {
                counter.fetch_add(1, Ordering::SeqCst);
                build()
            }),
            host: host.clone(),
            media_dir: dir.0.join("media"),
        };
        let bridge = WaBridge::new();
        let runner = bridge.clone();
        let data = dir.0.join("data");
        let worker = thread::spawn(move || runner.supervise_with(data, deps));
        Self {
            bridge,
            store,
            host,
            dir,
            commands,
            worker: Some(worker),
        }
    }
    pub fn launches(&self) -> usize {
        fs::read_to_string(self.dir.0.join("launches")).map_or(0, |s| s.lines().count())
    }
    pub fn marker(&self, name: &str) -> bool {
        self.dir.0.join(name).exists()
    }
    pub fn status(&self) -> (String, String) {
        let status = self.bridge.storage_status();
        let field = |name: &str| status[name].as_str().unwrap_or("").to_owned();
        (field("phase"), field("code"))
    }
    pub fn wait_status(&self, phase: &str, code: &str) {
        wait_for(&format!("estado {phase} {code}"), || {
            self.status() == (phase.to_owned(), code.to_owned())
        });
    }
    pub fn emitted(&self, payload: Value) -> bool {
        let events = self.host.0.lock().unwrap();
        events.contains(&("wa://storage".to_owned(), payload))
    }
    pub fn ready(&self) {
        self.wait_status("ready", "");
        assert!(self.emitted(json!({"phase":"ready"})));
    }
    /// Comprueba que el hilo del supervisor termina y no deja nada colgando.
    pub fn join(&mut self) {
        let worker = self.worker.take().unwrap();
        wait_for("fin del supervisor", || worker.is_finished());
        worker.join().unwrap();
    }
}

impl Drop for Rig {
    fn drop(&mut self) {
        *self.store.blocked.lock().unwrap() = false;
        self.store.unblocked.notify_all();
        self.bridge.shutdown_without_request();
    }
}

pub fn wait_for(what: &str, mut done: impl FnMut() -> bool) {
    let deadline = Instant::now() + Duration::from_secs(10);
    while !done() {
        assert!(Instant::now() < deadline, "no llegó: {what}");
        thread::sleep(Duration::from_millis(20));
    }
}

/// Más que la primera espera creciente (1 s): un relanzamiento indebido ya habría ocurrido.
pub fn settle() {
    thread::sleep(Duration::from_millis(1800));
}

#[path = "wa_bridge_fix_tests.rs"]
mod fixes;
#[path = "wa_bridge_retry_tests.rs"]
mod retries;
#[path = "wa_bridge_supervisor_tests.rs"]
mod supervisor;

#[path = "wa_bridge_final_tests.rs"]
mod final_fixes;

#[path = "wa_bridge_empty_pending_tests.rs"]
mod empty_pending;
