use super::*;
use crate::services::attachment_crypto::{sealed_len, AttachmentsKey, BLOCK, HEADER, TAG};
use std::{fs, path::Path};

pub(super) const ID: &str = "a4d278af-4338-4c13-9861-8902f7d0f40e";
pub(super) const OTHER: &str = "b1f0c3d2-1111-4222-8333-944445555666";
pub(super) const NAME: &str = "nombre-secreto.pdf";
const CHAT: &str = "5550001111@s.whatsapp.net";
const CAPTION: &str = "texto-secreto-del-pie";
pub(super) const BODY: &[u8] = b"%PDF-contenido-secreto-sintetico";

pub(super) struct Temp(pub(super) PathBuf);
impl Temp {
    pub(super) fn new() -> Self {
        let dir = std::env::temp_dir().join(format!("failed-enc-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        Self(dir.canonicalize().unwrap())
    }
}
impl Drop for Temp {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

pub(super) fn metadata(id: &str, size: u64) -> FailedMetadata {
    FailedMetadata {
        client_id: id.into(),
        chat_jid: CHAT.into(),
        kind: "document".into(),
        name: NAME.into(),
        caption: Some(CAPTION.into()),
        reply_to: None,
        size,
        created_at: 1,
        reason: "offline".into(),
        mentions: vec![],
    }
}
pub(super) fn save(temp: &Temp, store: &FailedStore, id: &str, body: &[u8]) -> Result<()> {
    let source = temp.0.join(NAME);
    fs::write(&source, body).unwrap();
    let out = store.save(
        store.generation(),
        &source,
        &metadata(id, body.len() as u64),
        |_| Some(u64::MAX),
    );
    fs::remove_file(source).unwrap();
    out
}
fn saved(body: &[u8]) -> (Temp, FailedStore, PathBuf) {
    let temp = Temp::new();
    let root = temp.0.join("saved");
    let store = FailedStore::new(root.clone());
    save(&temp, &store, ID, body).unwrap();
    (temp, store, root)
}
fn tree(dir: &Path) -> Vec<PathBuf> {
    let mut out = Vec::new();
    for entry in fs::read_dir(dir).into_iter().flatten().flatten() {
        let path = entry.path();
        if path.is_dir() {
            out.extend(tree(&path));
        }
        out.push(path);
    }
    out
}
fn assert_no_cleartext(dir: &Path) {
    for path in tree(dir) {
        let name = path
            .strip_prefix(dir)
            .unwrap()
            .to_string_lossy()
            .into_owned();
        assert!(
            !name.contains("secreto") && !name.contains("555000"),
            "{name}"
        );
        if path.is_file() {
            let bytes = fs::read(&path).unwrap();
            for secret in ["secreto", "555000", "%PDF", "offline", "document"] {
                let found = bytes.windows(secret.len()).any(|w| w == secret.as_bytes());
                assert!(!found, "{secret} en {name}");
            }
        }
    }
}
fn opened_dirs(root: &Path) -> usize {
    tree(root)
        .iter()
        .filter(|p| {
            p.file_name()
                .unwrap()
                .to_string_lossy()
                .starts_with(".open-")
        })
        .count()
}
fn listed(store: &FailedStore) -> Vec<String> {
    let mut ids: Vec<_> = store
        .list(|_, _| true)
        .unwrap()
        .into_iter()
        .map(|r| r.metadata.client_id)
        .collect();
    ids.sort();
    ids
}

#[test]
fn stores_only_two_opaque_private_files_and_nothing_in_clear() {
    let (_temp, store, root) = saved(BODY);
    let dir = root.join(ID);
    let mut names: Vec<_> = fs::read_dir(&dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .collect();
    names.sort();
    assert_eq!(names, ["data.enc", "meta.enc"]);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = |p: &Path| fs::metadata(p).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode(&dir), 0o700);
        assert_eq!(mode(&dir.join("data.enc")), 0o600);
        assert_eq!(mode(&dir.join("meta.enc")), 0o600);
    }
    assert_no_cleartext(&root);
    let records = store.list(|_, _| true).unwrap();
    assert_eq!(records[0].path, dir.join("data.enc"));
    assert_eq!(records[0].metadata.name, NAME);
    assert_eq!(records[0].metadata.caption.as_deref(), Some(CAPTION));
    assert_no_cleartext(&root);
}

#[test]
fn nothing_is_written_in_clear_while_copying() {
    let temp = Temp::new();
    let root = temp.0.join("saved");
    let source = temp.0.join(NAME);
    let body = b"%PDF-secreto".repeat(20_000);
    fs::write(&source, &body).unwrap();
    let store = FailedStore::new(root.clone());
    store
        .save_with(
            store.generation(),
            &source,
            &metadata(ID, body.len() as u64),
            |_| Some(u64::MAX),
            |input, output| {
                let n = std::io::copy(input, output)?;
                assert_no_cleartext(&root);
                Ok(n)
            },
            || true,
        )
        .unwrap();
    assert_no_cleartext(&root);
}

#[test]
fn opens_every_size_to_a_private_copy_and_removes_it() {
    for len in [1, BLOCK, BLOCK + 1, 3 * BLOCK + 17] {
        let body: Vec<u8> = (0..len).map(|i| (i % 251) as u8).collect();
        let (_temp, store, root) = saved(&body);
        let opened = store.open(ID).unwrap();
        let path = opened.path().to_path_buf();
        assert_eq!(path.file_name().unwrap(), NAME);
        let dir = path.parent().unwrap();
        assert_eq!(dir.parent().unwrap(), root);
        assert!(dir
            .file_name()
            .unwrap()
            .to_string_lossy()
            .starts_with(".open-"));
        assert_eq!(fs::read(&path).unwrap(), body, "{len}");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = |p: &Path| fs::metadata(p).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode(dir), 0o700);
            assert_eq!(mode(&path), 0o600);
        }
        drop(opened);
        assert_eq!(opened_dirs(&root), 0);
        assert_eq!(listed(&store), [ID]);
    }
}

#[test]
fn opened_copy_is_removed_on_failure_and_panic() {
    let (_temp, store, root) = saved(BODY);
    let failed: std::result::Result<(), ()> = (|| {
        let _opened = store.open(ID).map_err(|_| ())?;
        Err(())
    })();
    assert!(failed.is_err());
    assert_eq!(opened_dirs(&root), 0);
    let panicked = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let opened = store.open(ID).unwrap();
        assert!(opened.path().exists());
        panic!("fallo sintético");
    }));
    assert!(panicked.is_err());
    assert_eq!(opened_dirs(&root), 0);
    assert_no_cleartext(&root);
}

#[test]
fn cleanup_keeps_copies_in_use_and_removes_leftovers() {
    let (_temp, store, root) = saved(BODY);
    let opened = store.open(ID).unwrap();
    let stale = root.join(format!(".open-{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&stale).unwrap();
    fs::write(stale.join(NAME), BODY).unwrap();
    store.cleanup().unwrap();
    assert!(!stale.exists());
    assert!(opened.path().exists());
    store.purge().unwrap();
    assert!(!root.exists());
    drop(opened);
    assert!(!root.exists(), "soltar la copia no recrea nada");
}

#[test]
fn tampered_records_are_rejected_kept_and_do_not_hide_others() {
    let body = vec![b'x'; 2 * BLOCK + 5];
    let block = BLOCK + TAG;
    type Damage = fn(Vec<u8>, usize) -> Vec<u8>;
    let cases: [(&str, Damage, bool); 6] = [
        (
            "alterado",
            |mut b, _| {
                b[HEADER] ^= 1;
                b
            },
            false,
        ),
        ("cortado", |b, block| b[..HEADER + 2 * block].to_vec(), true),
        (
            "alargado",
            |mut b, _| {
                b.push(0);
                b
            },
            true,
        ),
        (
            "reordenado",
            |mut b, block| {
                let first = b[HEADER..HEADER + block].to_vec();
                b.copy_within(HEADER + block..HEADER + 2 * block, HEADER);
                b[HEADER + block..HEADER + 2 * block].copy_from_slice(&first);
                b
            },
            false,
        ),
        (
            "cabecera",
            |mut b, _| {
                b[10] ^= 1;
                b
            },
            false,
        ),
        ("vacío", |_, _| Vec::new(), true),
    ];
    for (label, damage, hidden) in cases {
        let (temp, store, root) = saved(&body);
        save(&temp, &store, OTHER, BODY).unwrap();
        let data = root.join(ID).join("data.enc");
        let bad = damage(fs::read(&data).unwrap(), block);
        fs::write(&data, &bad).unwrap();
        assert!(store.open(ID).is_err(), "{label}");
        assert_eq!(opened_dirs(&root), 0, "{label}");
        assert_eq!(fs::read(&data).unwrap(), bad, "{label}: no se borra");
        // list() no descifra el contenido: solo nota el cambio de tamaño.
        let expected: &[&str] = if hidden { &[OTHER] } else { &[ID, OTHER] };
        assert_eq!(listed(&store), expected, "{label}");
        assert!(store.open(OTHER).is_ok(), "{label}");
    }
}

#[test]
fn swapped_or_altered_files_between_records_are_rejected() {
    let (temp, store, root) = saved(BODY);
    save(&temp, &store, OTHER, BODY).unwrap();
    let file = |id: &str, name: &str| root.join(id).join(name);
    let original = fs::read(file(ID, "data.enc")).unwrap();
    for source in [file(OTHER, "data.enc"), file(ID, "meta.enc")] {
        fs::copy(source, file(ID, "data.enc")).unwrap();
        assert!(store.open(ID).is_err());
    }
    fs::write(file(ID, "data.enc"), &original).unwrap();
    let meta = fs::read(file(ID, "meta.enc")).unwrap();
    for bad in [
        fs::read(file(OTHER, "meta.enc")).unwrap(),
        original.clone(),
        meta[..meta.len() - 1].to_vec(),
        [meta.clone(), vec![0]].concat(),
    ] {
        fs::write(file(ID, "meta.enc"), &bad).unwrap();
        assert_eq!(listed(&store), [OTHER]);
        assert!(store.open(ID).is_err());
        assert!(file(ID, "meta.enc").exists());
    }
}

#[test]
fn without_key_nothing_is_saved_listed_or_opened_and_nothing_is_lost() {
    let temp = Temp::new();
    let root = temp.0.join("saved");
    let store = FailedStore::with_key(root.clone(), None);
    assert_eq!(
        save(&temp, &store, ID, BODY),
        Err(FailedStoreError::Storage)
    );
    assert!(!root.join(ID).exists());
    assert_no_cleartext(&root);

    store.set_key(Some(AttachmentsKey::from_bytes([3; 32])));
    save(&temp, &store, ID, BODY).unwrap();
    for key in [None, Some(AttachmentsKey::from_bytes([4; 32]))] {
        store.set_key(key);
        assert!(listed(&store).is_empty());
        assert!(store.open(ID).is_err());
        store.cleanup().unwrap();
        assert!(root.join(ID).join("data.enc").exists());
        assert_eq!(opened_dirs(&root), 0);
    }
    store.set_key(Some(AttachmentsKey::from_bytes([3; 32])));
    assert_eq!(listed(&store), [ID]);
}

#[test]
fn a_retry_copy_of_a_stored_record_counts_as_saved() {
    let (_temp, store, root) = saved(BODY);
    let data = root.join(ID).join("data.enc");
    let before = fs::read(&data).unwrap();
    store
        .save(
            store.generation(),
            &data,
            &metadata(ID, BODY.len() as u64),
            |_| Some(u64::MAX),
        )
        .unwrap();
    assert_eq!(fs::read(data).unwrap(), before);
}

#[test]
fn limits_count_the_encrypted_size() {
    let temp = Temp::new();
    let root = temp.0.join("saved");
    let store = FailedStore::new(root.clone());
    let need = sealed_len(BODY.len() as u64);
    // Libre justo: cabe el original, pero no lo cifrado.
    let source = temp.0.join(NAME);
    fs::write(&source, BODY).unwrap();
    let meta = metadata(ID, BODY.len() as u64);
    let free = MIN_FREE + need - 1;
    assert_eq!(
        store.save(store.generation(), &source, &meta, |_| Some(free)),
        Err(FailedStoreError::Limit)
    );
    store
        .save(store.generation(), &source, &meta, |_| Some(free + 1))
        .unwrap();
    // Con el cupo lleno salvo por el tamaño original, lo cifrado ya no cabe.
    let used = fs::metadata(root.join(ID).join("data.enc")).unwrap().len();
    assert_eq!(used, need);
    let filler = root.join(OTHER);
    fs::create_dir_all(&filler).unwrap();
    fs::File::create(filler.join("data.enc"))
        .unwrap()
        .set_len(MAX_BYTES - used - need + 1)
        .unwrap();
    let third = metadata("c2f0c3d2-1111-4222-8333-944445555666", BODY.len() as u64);
    assert_eq!(
        store.save(store.generation(), &source, &third, |_| Some(u64::MAX)),
        Err(FailedStoreError::Limit)
    );
}

#[test]
fn cancelling_in_the_middle_of_a_copy_leaves_nothing() {
    let temp = Temp::new();
    let root = temp.0.join("saved");
    let source = temp.0.join(NAME);
    let body = b"%PDF-secreto".repeat(20_000);
    fs::write(&source, &body).unwrap();
    let store = FailedStore::new(root.clone());
    let result = store.save_with(
        store.generation(),
        &source,
        &metadata(ID, body.len() as u64),
        |_| Some(u64::MAX),
        |input, output| {
            let half = std::io::copy(&mut std::io::Read::take(&mut *input, 100_000), output)?;
            assert_no_cleartext(&root);
            store.invalidate_id(ID);
            Ok(half + std::io::copy(input, output)?)
        },
        || true,
    );
    assert_eq!(result, Err(FailedStoreError::Cancelled));
    assert_eq!(fs::read_dir(&root).unwrap().count(), 0);
}
