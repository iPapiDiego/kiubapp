//! Pruebas del llavero no disponible: la app queda bloqueada y solo se recupera al reintentar.
use super::*;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

struct FlakyStore {
    pin: Arc<Mutex<Option<String>>>,
    down: Arc<AtomicBool>,
}
impl PinStore for FlakyStore {
    fn get(&self) -> AppResult<String> {
        if self.down.load(Ordering::Acquire) {
            return Err(AppError::LockError);
        }
        self.pin
            .lock()
            .map_err(|_| AppError::LockError)?
            .clone()
            .ok_or(AppError::LockError)
    }
    fn exists(&self) -> AppResult<bool> {
        if self.down.load(Ordering::Acquire) {
            return Err(AppError::LockError);
        }
        Ok(self.pin.lock().map_err(|_| AppError::LockError)?.is_some())
    }
    fn set(&self, hash: &str) -> AppResult<()> {
        if self.down.load(Ordering::Acquire) {
            return Err(AppError::LockError);
        }
        *self.pin.lock().map_err(|_| AppError::LockError)? = Some(hash.into());
        Ok(())
    }
    fn delete(&self) -> AppResult<()> {
        if self.down.load(Ordering::Acquire) {
            return Err(AppError::LockError);
        }
        *self.pin.lock().map_err(|_| AppError::LockError)? = None;
        Ok(())
    }
    fn is_unavailable(&self) -> bool {
        self.down.load(Ordering::Acquire)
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
            "whatsapp-lock-availability-{}-{unique}-{next}",
            std::process::id()
        ))
        .join("lock.json")
}

fn servicio(
    path: &std::path::Path,
    pin: &Arc<Mutex<Option<String>>>,
    down: &Arc<AtomicBool>,
) -> LockService {
    LockService::with_store(
        path.into(),
        Box::new(FlakyStore {
            pin: Arc::clone(pin),
            down: Arc::clone(down),
        }),
    )
    .unwrap()
}

#[test]
fn llavero_caido_arranca_bloqueado_y_sin_datos() {
    let path = ruta();
    let pin = Arc::new(Mutex::new(Some(hash_pin("1234").unwrap())));
    let down = Arc::new(AtomicBool::new(true));
    let service = servicio(&path, &pin, &down);
    let status = service.status().unwrap();
    assert!(status.locked);
    assert!(status.keyring_unavailable);
    assert!(!status.enabled);
    {
        let mut state = service.inner.lock().unwrap();
        assert!(service.authenticate(&mut state, "1234").is_err());
        assert!(state.locked);
    }
    let still_down = service.retry().unwrap();
    assert!(still_down.locked && still_down.keyring_unavailable);
    down.store(false, Ordering::Release);
    let recovered = service.retry().unwrap();
    assert!(!recovered.keyring_unavailable);
    assert!(recovered.enabled && recovered.locked);
    {
        let mut state = service.inner.lock().unwrap();
        assert!(service.authenticate(&mut state, "1234").is_ok());
        state.locked = false;
    }
    assert!(!service.status().unwrap().locked);
}

#[test]
fn reintento_sin_pin_deja_de_estar_bloqueado_al_recuperar() {
    let path = ruta();
    let pin = Arc::new(Mutex::new(None));
    let down = Arc::new(AtomicBool::new(true));
    let service = servicio(&path, &pin, &down);
    assert!(service.status().unwrap().locked);
    down.store(false, Ordering::Release);
    let recovered = service.retry().unwrap();
    assert!(!recovered.keyring_unavailable);
    assert!(!recovered.enabled && !recovered.locked);
    assert!(!service.status().unwrap().keyring_unavailable);
}
