//! Enganches de listado, arranque y clave derivada del supervisor, sin llavero real.
use super::*;
use crate::services::{
    attachment_crypto::AttachmentsKey,
    data_key::{KeyStore, KeyStoreError},
    failed_attachments::{FailedMetadata, FailedStore},
    failed_epochs::FailedEpochs,
    wa_bridge::{SupervisorDeps, SupervisorHost, WaBridge},
};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::{
    fs,
    path::PathBuf,
    process::Command,
    sync::{Arc, Mutex},
    thread,
    time::{Duration, Instant},
};

const KNOWN: &[u8; 32] = b"Clave-Sintetica-De-Prueba-123456";
const ID: &str = "a4d278af-4338-4c13-9861-8902f7d0f40e";
const OTHER: &str = "b1f0c3d2-1111-4222-8333-944445555666";
const NAME: &str = "nombre-secreto.pdf";
const BODY: &[u8] = b"%PDF-contenido-secreto-sintetico";

struct Store {
    value: Mutex<Option<String>>,
}
impl KeyStore for Store {
    fn read(&self) -> Result<Option<String>, KeyStoreError> {
        Ok(self.value.lock().unwrap().clone())
    }
    fn write(&self, value: &str) -> Result<(), KeyStoreError> {
        *self.value.lock().unwrap() = Some(value.into());
        Ok(())
    }
}
struct Host;
impl SupervisorHost for Host {
    fn emit(&self, _topic: &str, _payload: Value) {}
}

const FAKE: &str = r#"
epoch="$1"
state() { printf '{"v":1,"event":"storage_state","data":%s}\n' "$1"; }
state '{"phase":"migrating"}'
state '{"phase":"ready"}'
while read -r line; do
  case "$line" in
    *'"cmd":"account_epoch"'*)
      id=$(printf '%s' "$line" | sed -n 's/.*"id":"\([^"]*\)".*/\1/p')
      printf '{"v":1,"id":"%s","ok":true,"data":{"epoch":"%s"}}\n' "$id" "$epoch" ;;
    *'"cmd":"shutdown"'*) exit 0 ;;
  esac
done
"#;

fn metadata(id: &str) -> FailedMetadata {
    FailedMetadata {
        client_id: id.into(),
        chat_jid: "5550001111@s.whatsapp.net".into(),
        kind: "document".into(),
        name: NAME.into(),
        caption: Some("texto-secreto".into()),
        reply_to: None,
        size: BODY.len() as u64,
        created_at: 1,
        reason: "offline".into(),
        mentions: vec![],
    }
}

fn temp(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("{name}-{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&dir).unwrap();
    dir
}

#[test]
fn listing_accepts_encrypted_records_and_legacy_valid_ones() {
    let temp = temp("wa-failed-list");
    let root = temp.join("saved");
    fs::create_dir_all(&root).unwrap();
    let source = temp.join("synthetic.pdf");
    fs::write(&source, b"%PDF-synthetic").unwrap();
    let store = FailedStore::new(root.clone());
    let first = FailedMetadata {
        name: "synthetic.pdf".into(),
        size: 14,
        ..metadata(ID)
    };
    store
        .save(store.generation(), &source, &first, |_| Some(u64::MAX))
        .unwrap();
    let legacy = root.join(OTHER);
    fs::create_dir_all(legacy.join("file")).unwrap();
    fs::write(legacy.join("file").join(NAME), BODY).unwrap();
    fs::write(
        legacy.join("metadata.json"),
        serde_json::to_vec(&metadata(OTHER)).unwrap(),
    )
    .unwrap();

    let records = store.list(listable).unwrap();
    assert_eq!(records.len(), 2);
    let encrypted = records
        .iter()
        .find(|record| record.metadata.client_id == ID)
        .unwrap();
    assert_eq!(encrypted.path.file_name().unwrap(), "data.enc");
    let item = Item::stored(
        &encrypted.metadata.name,
        "document",
        encrypted.metadata.size,
        encrypted.path.clone(),
    );
    assert_eq!(item.name, "synthetic.pdf");
    assert_eq!(item.path, encrypted.path);
    let old = records
        .iter()
        .find(|record| record.metadata.client_id == OTHER)
        .unwrap();
    assert_eq!(old.path, legacy.join("file").join(NAME));
    assert!(listable(old.path.as_path(), "document"));
    assert!(!listable(old.path.as_path(), "image"));
    assert!(listable(&legacy.join("data.enc"), "image"));
    fs::remove_dir_all(temp).unwrap();
}

#[test]
fn startup_activation_converts_legacy_with_the_derived_key() {
    let temp = temp("wa-failed-start");
    let data = temp.join("data");
    fs::create_dir_all(&data).unwrap();
    let root = temp.join("failed-attachments");
    let epoch = "a4d278af-4338-4c13-9861-8902f7d0f40e";
    let dir = root.join(epoch).join(ID);
    fs::create_dir_all(dir.join("file")).unwrap();
    fs::write(dir.join("file").join(NAME), BODY).unwrap();
    fs::write(
        dir.join("metadata.json"),
        serde_json::to_vec(&metadata(ID)).unwrap(),
    )
    .unwrap();
    let script = temp.join("fake.sh");
    fs::write(&script, FAKE).unwrap();
    let store = Arc::new(Store {
        value: Mutex::new(Some(STANDARD.encode(KNOWN))),
    });
    let deps = SupervisorDeps {
        store,
        command: Box::new(move || {
            let mut command = Command::new("/bin/sh");
            command.arg(&script).arg(epoch);
            command
        }),
        host: Arc::new(Host),
        media_dir: temp.join("media"),
    };
    let bridge = WaBridge::new();
    let runner = bridge.clone();
    let data_dir = data.clone();
    let worker = thread::spawn(move || runner.supervise_with(data_dir, deps));
    let deadline = Instant::now() + Duration::from_secs(10);
    let mut answer = None;
    while Instant::now() < deadline {
        if let Ok(value) = bridge.request("account_epoch", json!({})) {
            answer = Some(value);
            break;
        }
        thread::sleep(Duration::from_millis(20));
    }
    assert_eq!(
        answer.as_ref().and_then(|value| value["epoch"].as_str()),
        Some(epoch)
    );
    let expected = AttachmentsKey::derive(KNOWN);
    let derived = bridge.attachments_key().expect("clave derivada");
    assert_eq!(derived.as_bytes(), expected.as_bytes());

    let manager = Arc::new(FailedEpochs::new(root.clone()));
    activate_and_convert(&manager, &bridge);
    let mut names: Vec<_> = fs::read_dir(&dir)
        .unwrap()
        .map(|entry| entry.unwrap().file_name().into_string().unwrap())
        .collect();
    names.sort();
    assert_eq!(names, ["data.enc", "meta.enc"]);
    assert!(!dir.join("metadata.json").exists());
    assert!(!dir.join("file").exists());
    assert_ne!(fs::read(dir.join("data.enc")).unwrap(), BODY);
    let active = manager.activate(epoch).unwrap();
    assert_eq!(fs::read(active.open(ID).unwrap().path()).unwrap(), BODY);

    bridge.shutdown();
    let _ = worker.join();
    fs::remove_dir_all(temp).unwrap();
}
