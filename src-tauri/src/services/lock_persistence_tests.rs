//! Pruebas del arranque y de los intentos sin usar el llavero del sistema.
use super::*;
use std::sync::Arc;

struct Almacen(Mutex<Option<String>>);
struct AlmacenCompartido(Arc<Almacen>);
impl PinStore for AlmacenCompartido {
    fn get(&self) -> AppResult<String> {
        self.0
             .0
            .lock()
            .map_err(|_| AppError::LockError)?
            .clone()
            .ok_or(AppError::LockError)
    }
    fn exists(&self) -> AppResult<bool> {
        Ok(self.0 .0.lock().map_err(|_| AppError::LockError)?.is_some())
    }
    fn set(&self, hash: &str) -> AppResult<()> {
        *self.0 .0.lock().map_err(|_| AppError::LockError)? = Some(hash.into());
        Ok(())
    }
    fn delete(&self) -> AppResult<()> {
        *self.0 .0.lock().map_err(|_| AppError::LockError)? = None;
        Ok(())
    }
}
fn ruta() -> PathBuf {
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let next = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let unique = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    std::env::temp_dir()
        .join(format!(
            "whatsapp-lock-test-{}-{unique}-{next}",
            std::process::id()
        ))
        .join("lock.json")
}
fn servicio(path: &std::path::Path, store: &Arc<Almacen>) -> LockService {
    LockService::with_store(path.into(), Box::new(AlmacenCompartido(Arc::clone(store)))).unwrap()
}

#[test]
fn llavero_decide_estado_si_falta_o_se_corrompe_el_json() {
    let path = ruta();
    let store = Arc::new(Almacen(Mutex::new(Some("hash".into()))));
    let initial = servicio(&path, &store).status().unwrap();
    assert!(initial.enabled && initial.locked);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(&path, b"datos corruptos").unwrap();
    let recovered = servicio(&path, &store).status().unwrap();
    assert!(recovered.enabled && recovered.locked);
    assert_eq!(recovered.timeout_minutes, 5);
    fs::write(&path, br#"{"enabled":false,"timeoutMinutes":9}"#).unwrap();
    assert!(servicio(&path, &store).status().unwrap().enabled);
    *store.0.lock().unwrap() = None;
    fs::write(&path, br#"{"enabled":true,"timeoutMinutes":9}"#).unwrap();
    let disabled = servicio(&path, &store).status().unwrap();
    assert!(!disabled.enabled && !disabled.locked);
    fs::remove_dir_all(path.parent().unwrap()).unwrap();
}

#[test]
fn intentos_y_espera_sobreviven_al_reinicio() {
    let path = ruta();
    let store = Arc::new(Almacen(Mutex::new(Some(hash_pin("1234").unwrap()))));
    let first = servicio(&path, &store);
    {
        let mut state = first.inner.lock().unwrap();
        for _ in 0..5 {
            assert!(first.authenticate_and_save(&mut state, "9999").is_err());
        }
    }
    let contents = fs::read_to_string(&path).unwrap();
    assert!(!contents.contains("enabled"));
    let second = servicio(&path, &store);
    let mut state = second.inner.lock().unwrap();
    assert_eq!(state.failures, 5);
    assert!(LockService::status_inner(&state).retry_after_seconds > 0);
    assert!(second.authenticate_and_save(&mut state, "1234").is_err());
    state.retry_at = Some(Instant::now() - Duration::from_secs(1));
    assert!(second.authenticate_and_save(&mut state, "1234").is_ok());
    drop(state);
    let third = servicio(&path, &store);
    assert_eq!(third.inner.lock().unwrap().failures, 0);
    assert_eq!(third.status().unwrap().retry_after_seconds, 0);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(
            fs::metadata(&path).unwrap().permissions().mode() & 0o777,
            0o600
        );
    }
    fs::remove_dir_all(path.parent().unwrap()).unwrap();
}
