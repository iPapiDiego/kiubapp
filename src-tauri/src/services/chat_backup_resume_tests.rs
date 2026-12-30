//! Los marcadores de una operación interrumpida se vuelven a procesar.
use super::*;
use std::{
    fs,
    os::unix::fs::PermissionsExt,
    sync::atomic::{AtomicUsize, Ordering},
};

struct Env {
    dir: PathBuf,
    restarts: AtomicUsize,
}
impl BackupEnv for Env {
    fn data_dir(&self) -> PathBuf {
        self.dir.clone()
    }
    fn locked(&self) -> bool {
        false
    }
    fn confirm(&self, _: Prompt) -> bool {
        true
    }
    fn storage_code(&self) -> Option<String> {
        Some("backup_failed".into())
    }
    fn restart(&self) {
        self.restarts.fetch_add(1, Ordering::SeqCst);
    }
}
#[test]
fn marcador_previo_valido_reinicia_tanto_restore_como_skip() {
    for prompt in [Prompt::Restore, Prompt::Skip] {
        let dir = std::env::temp_dir().join(format!("kiub-resume-{}", uuid::Uuid::new_v4()));
        let copy = dir.join("copia");
        fs::create_dir_all(&copy).unwrap();
        fs::write(copy.join("chats.db"), b"test").unwrap();
        fs::write(
            copy.join("info.json"),
            r#"{"created_at":1,"generation":2,"bytes":4,"account":"test"}"#,
        )
        .unwrap();
        fs::write(dir.join("cuenta-actual"), "test").unwrap();
        let name = if prompt == Prompt::Restore {
            "restaurar"
        } else {
            "sin-copia"
        };
        let marker = copy.join(name);
        fs::write(&marker, "").unwrap();
        fs::set_permissions(&marker, fs::Permissions::from_mode(0o600)).unwrap();
        let env = Env {
            dir: dir.clone(),
            restarts: AtomicUsize::new(0),
        };
        let result = if prompt == Prompt::Restore {
            ChatBackup.restore(&env)
        } else {
            ChatBackup.skip(&env)
        };
        assert_eq!(result, Ok(()));
        assert_eq!(env.restarts.load(Ordering::SeqCst), 1);
        fs::remove_dir_all(dir).unwrap();
    }
}
