//! M3: apartar las bases sin borrar nada. Solo carpetas temporales.
use super::*;
use std::{
    fs, io,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
};

const STAMP: &str = "20261226T201500Z";

struct Temp(PathBuf);
impl Temp {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!("kiub-reset-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&path).unwrap();
        Self(path)
    }
}
impl Drop for Temp {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn names() -> Vec<String> {
    let mut out = Vec::new();
    for base in ["session.db", "chats.db"] {
        for copy in ["", ".plain", ".encrypting"] {
            for aux in ["", "-wal", "-shm", "-journal"] {
                out.push(format!("{base}{copy}{aux}"));
            }
        }
    }
    out
}

fn fill(dir: &Path) {
    for name in names() {
        fs::write(dir.join(&name), name.as_bytes()).unwrap();
    }
    fs::write(dir.join("ajeno.json"), b"ajeno").unwrap();
}

fn assert_all_in(dir: &Path) {
    for name in names() {
        assert_eq!(
            fs::read(dir.join(&name)).unwrap(),
            name.as_bytes(),
            "{name}"
        );
    }
}

#[test]
fn moves_both_databases_with_every_auxiliary_file_and_deletes_nothing() {
    let dir = Temp::new();
    fill(&dir.0);
    let target = move_aside(&dir.0, STAMP).unwrap();
    assert_eq!(target, dir.0.join(format!("sin-clave-{STAMP}")));
    let mode = fs::metadata(&target).unwrap().permissions().mode();
    assert_eq!(mode & 0o777, 0o700);
    assert_all_in(&target);
    for name in names() {
        assert!(!dir.0.join(&name).exists(), "{name}");
    }
    assert_eq!(fs::read(dir.0.join("ajeno.json")).unwrap(), b"ajeno");
}

#[test]
fn never_overwrites_a_previous_folder() {
    let dir = Temp::new();
    let previous = dir.0.join(format!("sin-clave-{STAMP}"));
    fs::create_dir(&previous).unwrap();
    fs::write(previous.join("chats.db"), b"anterior").unwrap();
    fill(&dir.0);
    match move_aside(&dir.0, STAMP) {
        Ok(target) => {
            assert_ne!(target, previous);
            assert_all_in(&target);
        }
        Err(_) => assert_all_in(&dir.0),
    }
    assert_eq!(fs::read(previous.join("chats.db")).unwrap(), b"anterior");
}

#[test]
fn a_failure_halfway_puts_everything_back() {
    let dir = Temp::new();
    fill(&dir.0);
    let mut calls = 0;
    let result = move_aside_with(&dir.0, STAMP, &mut |from, to| {
        calls += 1;
        if calls == 3 {
            return Err(io::Error::other("fallo sintetico"));
        }
        fs::rename(from, to)
    });
    assert!(result.is_err());
    assert!(calls >= 3);
    assert_all_in(&dir.0);
}
