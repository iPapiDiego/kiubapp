//! Servidor HTTP local y utilidades de prueba del actualizador.
use super::{network::NetworkConfig, store::TokenStore, *};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    io::{Read, Write},
    net::{SocketAddr, TcpListener, TcpStream},
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        Arc, Mutex,
    },
    thread::{self, JoinHandle},
    time::Duration,
};

pub(super) const TEST_TOKEN: &str = "github_pat_SUPERSECRET_token_1234567890";
pub(super) const TARGET: &str = "test-target";
pub(super) const REPO_PATH: &str = "/repos/iPapiDiego/whatsapp-app";

#[derive(Clone)]
pub(super) struct Recorded {
    pub(super) path: String,
    pub(super) headers: HashMap<String, String>,
}
#[derive(Clone)]
pub(super) struct TestResponse {
    pub(super) status: u16,
    pub(super) headers: Vec<(String, String)>,
    pub(super) body: Vec<u8>,
}
impl TestResponse {
    pub(super) fn json(status: u16, value: Value) -> Self {
        Self {
            status,
            headers: vec![("Content-Type".into(), "application/json".into())],
            body: value.to_string().into_bytes(),
        }
    }
    pub(super) fn status(status: u16) -> Self {
        Self {
            status,
            headers: Vec::new(),
            body: Vec::new(),
        }
    }
    pub(super) fn redirect(location: String) -> Self {
        Self {
            status: 302,
            headers: vec![("Location".into(), location)],
            body: Vec::new(),
        }
    }
    pub(super) fn raw(body: &[u8]) -> Self {
        Self {
            status: 200,
            headers: Vec::new(),
            body: body.to_vec(),
        }
    }
}
pub(super) type Handler = Arc<dyn Fn(&Recorded, &str) -> TestResponse + Send + Sync>;

pub(super) struct TestServer {
    addr: SocketAddr,
    requests: Arc<Mutex<Vec<Recorded>>>,
    stop: Arc<AtomicBool>,
    handle: Option<JoinHandle<()>>,
}
impl TestServer {
    pub(super) fn start(handler: Handler) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind local test server");
        let addr = listener.local_addr().expect("local addr");
        listener
            .set_nonblocking(true)
            .expect("nonblocking listener");
        let requests = Arc::new(Mutex::new(Vec::new()));
        let stop = Arc::new(AtomicBool::new(false));
        let thread_requests = Arc::clone(&requests);
        let thread_stop = Arc::clone(&stop);
        let handle = thread::spawn(move || {
            while !thread_stop.load(Ordering::Acquire) {
                match listener.accept() {
                    Ok((mut stream, _)) => {
                        let _ = handle_connection(&mut stream, &handler, &thread_requests);
                    }
                    Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                        thread::sleep(Duration::from_millis(5));
                    }
                    Err(_) => break,
                }
            }
        });
        Self {
            addr,
            requests,
            stop,
            handle: Some(handle),
        }
    }
    pub(super) fn base(&self) -> String {
        format!("http://127.0.0.1:{}", self.addr.port())
    }
    pub(super) fn requests(&self) -> Vec<Recorded> {
        self.requests.lock().expect("requests lock").clone()
    }
}
impl Drop for TestServer {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Release);
        let _ = TcpStream::connect(self.addr);
        if let Some(handle) = self.handle.take() {
            let _ = handle.join();
        }
    }
}
pub(super) fn handle_connection(
    stream: &mut TcpStream,
    handler: &Handler,
    requests: &Arc<Mutex<Vec<Recorded>>>,
) -> std::io::Result<()> {
    stream.set_nonblocking(false)?;
    stream.set_read_timeout(Some(Duration::from_secs(2)))?;
    let mut data = Vec::new();
    let mut buffer = [0u8; 2048];
    while !data.windows(4).any(|window| window == b"\r\n\r\n") {
        let read = stream.read(&mut buffer)?;
        if read == 0 {
            break;
        }
        data.extend_from_slice(&buffer[..read]);
    }
    let text = String::from_utf8_lossy(&data);
    let mut lines = text.split("\r\n");
    let first = lines.next().unwrap_or("");
    let path = first.split_whitespace().nth(1).unwrap_or("/").to_string();
    let mut headers = HashMap::new();
    for line in lines {
        if let Some((name, value)) = line.split_once(':') {
            headers.insert(name.trim().to_ascii_lowercase(), value.trim().to_string());
        }
    }
    let request = Recorded { path, headers };
    requests
        .lock()
        .expect("requests lock")
        .push(request.clone());
    let base = format!("http://127.0.0.1:{}", stream.local_addr()?.port());
    let response = handler(&request, &base);
    let reason = match response.status {
        200 => "OK",
        302 => "Found",
        401 => "Unauthorized",
        403 => "Forbidden",
        404 => "Not Found",
        429 => "Too Many Requests",
        _ => "Error",
    };
    let mut head = format!(
        "HTTP/1.1 {} {}\r\nContent-Length: {}\r\nConnection: close\r\n",
        response.status,
        reason,
        response.body.len()
    );
    for (name, value) in response.headers {
        head.push_str(&format!("{name}: {value}\r\n"));
    }
    head.push_str("\r\n");
    stream.write_all(head.as_bytes())?;
    stream.write_all(&response.body)?;
    stream.flush()
}

#[derive(Clone, Default)]
pub(super) struct MemoryStore {
    token: Arc<Mutex<Option<String>>>,
    reads: Arc<AtomicUsize>,
}
impl MemoryStore {
    pub(super) fn with(token: Option<&str>) -> Self {
        Self {
            token: Arc::new(Mutex::new(token.map(str::to_string))),
            reads: Arc::new(AtomicUsize::new(0)),
        }
    }
    pub(super) fn snapshot(&self) -> Option<String> {
        self.token.lock().expect("token lock").clone()
    }
    pub(super) fn reads(&self) -> usize {
        self.reads.load(Ordering::Acquire)
    }
}
impl TokenStore for MemoryStore {
    fn get(&self) -> AppResult<String> {
        self.reads.fetch_add(1, Ordering::AcqRel);
        self.snapshot().ok_or(AppError::UpdaterNoToken)
    }
    fn exists(&self) -> AppResult<bool> {
        self.reads.fetch_add(1, Ordering::AcqRel);
        Ok(self.snapshot().is_some())
    }
    fn set(&self, token: &str) -> AppResult<()> {
        *self.token.lock().expect("token lock") = Some(token.to_string());
        Ok(())
    }
    fn delete(&self) -> AppResult<()> {
        *self.token.lock().expect("token lock") = None;
        Ok(())
    }
}

pub(super) fn release_json(version: &str, notes: &str, asset_id: u64) -> Value {
    json!({
        "tag_name": format!("v{version}"),
        "body": notes,
        "published_at": "2026-01-02T03:04:05Z",
        "draft": false,
        "prerelease": false,
        "assets": [{"id": asset_id, "name": "latest.json"}]
    })
}
pub(super) fn manifest_json(
    base: &str,
    version: &str,
    signature: &str,
    asset_id: u64,
    target: &str,
) -> Value {
    let mut platforms = serde_json::Map::new();
    platforms.insert(
        target.to_string(),
        json!({
            "url": format!("{base}{REPO_PATH}/releases/assets/{asset_id}"),
            "signature": signature
        }),
    );
    json!({
        "version": version,
        "notes": "Notas de la versión\ncon texto plano",
        "pub_date": "2026-01-02T03:04:05Z",
        "platforms": platforms
    })
}
pub(super) fn temp_path(name: &str) -> std::path::PathBuf {
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let next = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .expect("clock")
        .as_nanos();
    std::env::temp_dir()
        .join(format!(
            "wa-updater-{name}-{}-{nanos}-{next}",
            std::process::id()
        ))
        .join("updater.json")
}
pub(super) fn local_net(base: &str) -> NetworkConfig {
    NetworkConfig {
        api_base: base.to_string(),
        repo: "iPapiDiego/whatsapp-app".to_string(),
        allow_http: true,
        allowed_hosts: vec!["127.0.0.1".to_string()],
    }
}
pub(super) fn local_service(
    base: &str,
    store: MemoryStore,
    current: &str,
    target: &str,
    kind: InstallKind,
) -> (UpdaterService, std::path::PathBuf) {
    let path = temp_path("state");
    let service = UpdaterService::with_parts(
        path.clone(),
        Box::new(store),
        "cHVibGlj",
        current,
        target,
        kind,
        local_net(base),
    );
    (service, path)
}
pub(super) fn github_router(
    release: Value,
    manifest: Option<Value>,
    manifest_status: u16,
) -> Handler {
    Arc::new(move |request, base| {
        if request.path == format!("{REPO_PATH}/releases/latest") {
            return TestResponse::json(200, release.clone());
        }
        if request.path == format!("{REPO_PATH}/releases/assets/101") {
            if manifest_status != 200 {
                return TestResponse::status(manifest_status);
            }
            if let Some(manifest) = manifest.clone() {
                let mut value = manifest;
                if let Some(platforms) = value.get_mut("platforms").and_then(Value::as_object_mut) {
                    for platform in platforms.values_mut() {
                        if let Some(url) = platform.get_mut("url").and_then(|value| value.as_str())
                        {
                            let suffix = url
                                .rsplit("/releases/assets/")
                                .next()
                                .unwrap_or("202")
                                .to_string();
                            platform["url"] =
                                json!(format!("{base}{REPO_PATH}/releases/assets/{suffix}"));
                        }
                    }
                }
                return TestResponse::json(200, value);
            }
        }
        TestResponse::status(404)
    })
}
