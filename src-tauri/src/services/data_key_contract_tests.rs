//! N7: un fallo de disco o permisos en la carpeta de datos no es un llavero caído.
use super::*;
use std::{fs, os::unix::fs::PermissionsExt, path::PathBuf};

struct Empty;
impl KeyStore for Empty {
    fn read(&self) -> Result<Option<String>, KeyStoreError> {
        Ok(None)
    }
    fn write(&self, _: &str) -> Result<(), KeyStoreError> {
        panic!("no se debe crear una clave si no se puede leer la carpeta")
    }
}

fn temp() -> PathBuf {
    let path = std::env::temp_dir().join(format!("kiub-io-{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&path).unwrap();
    path
}

fn code(dir: &std::path::Path) -> String {
    match DataKey::load(&Empty, dir) {
        Ok(_) => "ok".into(),
        Err(error) => error.code().to_owned(),
    }
}

#[test]
fn a_data_dir_that_is_a_file_is_other() {
    let root = temp();
    fs::write(root.join("data"), b"x").unwrap();
    assert_eq!(code(&root.join("data")), "other");
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn a_database_that_cannot_be_read_is_other() {
    let root = temp();
    fs::create_dir(root.join("chats.db")).unwrap();
    assert_eq!(code(&root), "other");
    fs::remove_dir(root.join("chats.db")).unwrap();
    fs::write(root.join("session.db"), [1; 32]).unwrap();
    fs::set_permissions(root.join("session.db"), fs::Permissions::from_mode(0)).unwrap();
    // Como root los permisos no impiden leer; ahí esta parte no aplica.
    if fs::read(root.join("session.db")).is_err() {
        assert_eq!(code(&root), "other");
    }
    fs::remove_dir_all(root).unwrap();
}
