//! Conversión de las copias en claro de la 1.3.0.
use super::*;
use std::{fs, io, os::unix::fs::PermissionsExt, path::Path};

const ID: &str = "a4d278af-4338-4c13-9861-8902f7d0f40e";
const OTHER: &str = "b1f0c3d2-1111-4222-8333-944445555666";
const BODY: &[u8] = b"%PDF-contenido-secreto-sintetico";
const STEPS: [&str; 8] = [
    "data-write",
    "data-verify",
    "data-publish",
    "meta-write",
    "meta-verify",
    "meta-publish",
    "remove-metadata",
    "remove-file",
];

struct Temp(PathBuf);
impl Drop for Temp {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
fn metadata(id: &str) -> FailedMetadata {
    FailedMetadata {
        client_id: id.into(),
        chat_jid: "5550001111@s.whatsapp.net".into(),
        kind: "document".into(),
        name: "nombre-secreto.pdf".into(),
        caption: Some("texto-secreto".into()),
        reply_to: None,
        size: BODY.len() as u64,
        created_at: 1,
        reason: "offline".into(),
        mentions: vec![],
    }
}
/// Escribe un registro tal como lo dejaba la 1.3.0.
fn legacy(root: &Path, id: &str) {
    let dir = root.join(id);
    fs::create_dir_all(dir.join("file")).unwrap();
    fs::write(dir.join("file/nombre-secreto.pdf"), BODY).unwrap();
    fs::write(
        dir.join("metadata.json"),
        serde_json::to_vec(&metadata(id)).unwrap(),
    )
    .unwrap();
}
fn setup() -> (Temp, FailedStore, PathBuf) {
    let temp = std::env::temp_dir().join(format!("failed-legacy-{}", uuid::Uuid::new_v4()));
    let root = temp.join("saved");
    legacy(&root, ID);
    (Temp(temp), FailedStore::new(root.clone()), root)
}
fn legacy_complete(root: &Path, id: &str) -> bool {
    let dir = root.join(id);
    fs::read(dir.join("file/nombre-secreto.pdf")).is_ok_and(|b| b == BODY)
        && dir.join("metadata.json").exists()
}
fn assert_converted(store: &FailedStore, root: &Path, id: &str) {
    let dir = root.join(id);
    let mut names: Vec<_> = fs::read_dir(&dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .collect();
    names.sort();
    assert_eq!(names, ["data.enc", "meta.enc"]);
    assert_eq!(fs::read(store.open(id).unwrap().path()).unwrap(), BODY);
    let records = store.list(|_, _| true).unwrap();
    let record = records.iter().find(|r| r.metadata.client_id == id).unwrap();
    assert_eq!(record.metadata.caption.as_deref(), Some("texto-secreto"));
}

#[test]
fn unconverted_copies_are_still_listed_and_retryable() {
    let (_temp, store, root) = setup();
    let records = store.list(|_, _| true).unwrap();
    assert_eq!(
        records[0].path,
        root.join(ID).join("file/nombre-secreto.pdf")
    );
    assert_eq!(fs::read(store.open(ID).unwrap().path()).unwrap(), BODY);
    assert!(legacy_complete(&root, ID));
}

#[test]
fn converts_each_copy_and_leaves_no_cleartext() {
    let (_temp, store, root) = setup();
    legacy(&root, OTHER);
    store.convert_legacy().unwrap();
    assert_converted(&store, &root, ID);
    assert_converted(&store, &root, OTHER);
    store.convert_legacy().unwrap(); // repetir no cambia nada
    assert_converted(&store, &root, ID);
}

#[test]
fn calls_every_step_in_order() {
    let (_temp, store, _root) = setup();
    let mut seen = Vec::new();
    store
        .convert_legacy_with(|step| {
            seen.push(step.to_owned());
            Ok(())
        })
        .unwrap();
    assert_eq!(seen, STEPS);
}

#[test]
fn a_cut_at_any_step_keeps_a_whole_copy_and_converges_later() {
    for cut in STEPS {
        let (_temp, store, root) = setup();
        let result = store.convert_legacy_with(|step| {
            if step == cut {
                return Err(io::Error::other("corte"));
            }
            Ok(())
        });
        assert!(result.is_err(), "{cut}");
        let converted = store.open(ID).map(|o| fs::read(o.path()).unwrap());
        assert!(
            legacy_complete(&root, ID) || converted.as_ref().is_ok_and(|b| b == BODY),
            "{cut}: se perdió la copia"
        );
        assert_eq!(store.list(|_, _| true).unwrap().len(), 1, "{cut}");
        // Arranque siguiente.
        let next = FailedStore::new(root.clone());
        next.cleanup().unwrap();
        next.convert_legacy().unwrap();
        assert_converted(&next, &root, ID);
    }
}

#[test]
fn a_bad_read_back_keeps_the_original() {
    for (step, temp_name) in [
        ("data-verify", "data.enc.tmp"),
        ("meta-verify", "meta.enc.tmp"),
    ] {
        let (_temp, store, root) = setup();
        let target = root.join(ID).join(temp_name);
        let result = store.convert_legacy_with(|now| {
            if now == step {
                let mut bytes = fs::read(&target)?;
                *bytes.last_mut().unwrap() ^= 1;
                fs::write(&target, bytes)?;
            }
            Ok(())
        });
        assert!(result.is_err(), "{step}");
        assert!(legacy_complete(&root, ID), "{step}");
    }
}

#[test]
fn a_damaged_pair_never_causes_the_original_to_be_deleted() {
    let (_temp, store, root) = setup();
    fs::write(root.join(ID).join("data.enc"), b"basura").unwrap();
    fs::write(root.join(ID).join("meta.enc"), b"basura").unwrap();
    store.convert_legacy().unwrap();
    assert_converted(&store, &root, ID);
}

#[test]
fn an_incomplete_original_is_left_untouched() {
    let (_temp, store, root) = setup();
    let file = root.join(ID).join("file/nombre-secreto.pdf");
    fs::write(&file, &BODY[..5]).unwrap();
    let _ = store.convert_legacy();
    assert_eq!(fs::read(file).unwrap(), &BODY[..5]);
    assert!(root.join(ID).join("metadata.json").exists());
}

#[test]
fn without_key_the_copy_stays_as_it_was() {
    let (_temp, _, root) = setup();
    let store = FailedStore::with_key(root.clone(), None);
    assert_eq!(store.convert_legacy(), Err(FailedStoreError::Storage));
    assert!(legacy_complete(&root, ID));
    assert!(!root.join(ID).join("data.enc").exists());
    assert_eq!(store.list(|_, _| true).unwrap().len(), 1);
}

#[test]
fn logout_or_discard_during_conversion_does_not_resurrect_anything() {
    for purge in [true, false] {
        let (_temp, store, root) = setup();
        let _ = store.convert_legacy_with(|step| {
            if step == "meta-write" {
                if purge {
                    store.purge().unwrap();
                } else {
                    store.remove(ID).unwrap();
                }
            }
            Ok(())
        });
        assert!(!root.join(ID).exists(), "purge={purge}");
    }
}

#[test]
fn a_sync_failure_before_deleting_keeps_the_original_and_retries_later() {
    let (_temp, store, root) = setup();
    let dir = root.join(ID);
    let result = store.convert_legacy_with(|step| {
        if step == "remove-metadata" {
            fs::set_permissions(&dir, fs::Permissions::from_mode(0o300))?;
        }
        Ok(())
    });
    fs::set_permissions(&dir, fs::Permissions::from_mode(0o700)).unwrap();
    assert!(result.is_err());
    assert!(legacy_complete(&root, ID));
    assert!(dir.join("data.enc").exists());
    assert!(dir.join("meta.enc").exists());
    let next = FailedStore::new(root.clone());
    next.cleanup().unwrap();
    next.convert_legacy().unwrap();
    assert_converted(&next, &root, ID);
}
