use super::*;
use std::sync::Mutex;

#[derive(Default)]
struct FakeStore(Mutex<Option<String>>);
impl KeyStore for FakeStore {
    fn read(&self) -> Result<Option<String>, KeyStoreError> {
        Ok(self.0.lock().unwrap().clone())
    }
    fn write(&self, value: &str) -> Result<(), KeyStoreError> {
        *self.0.lock().unwrap() = Some(value.to_owned());
        Ok(())
    }
}

#[test]
fn only_migration_leftovers_allow_a_new_key() {
    let dir = std::env::temp_dir().join(format!("kiubapp-key-test-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&dir).unwrap();
    std::fs::write(dir.join("session.db.plain"), b"synthetic").unwrap();
    std::fs::write(dir.join("session.db.encrypting"), b"synthetic").unwrap();
    let store = FakeStore::default();
    assert!(DataKey::load(&store, &dir).is_ok());
    assert!(store.read().unwrap().is_some());
    std::fs::remove_dir_all(dir).unwrap();
}
