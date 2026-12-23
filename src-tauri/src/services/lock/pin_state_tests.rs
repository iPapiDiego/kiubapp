//! Arranque sin llavero: los cuatro casos y cuándo se anota el dato.
use super::super::{keyring::PinStore, Preferences};
use super::*;
use crate::utils::error::AppError;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use std::{fs, path::PathBuf};

#[derive(Default)]
struct Llavero {
    pin: Mutex<Option<String>>,
    down: AtomicBool,
    reject: AtomicBool,
}
struct Compartido(Arc<Llavero>);
impl Compartido {
    fn up(&self) -> AppResult<()> {
        if self.0.down.load(Ordering::Acquire) {
            return Err(AppError::LockError);
        }
        Ok(())
    }
}
impl PinStore for Compartido {
    fn get(&self) -> AppResult<String> {
        self.up()?;
        let pin = self.0.pin.lock().map_err(|_| AppError::LockError)?;
        pin.clone().ok_or(AppError::LockError)
    }
    fn exists(&self) -> AppResult<bool> {
        self.up()?;
        Ok(self
            .0
            .pin
            .lock()
            .map_err(|_| AppError::LockError)?
            .is_some())
    }
    fn set(&self, hash: &str) -> AppResult<()> {
        self.up()?;
        if self.0.reject.load(Ordering::Acquire) {
            return Err(AppError::LockError);
        }
        *self.0.pin.lock().map_err(|_| AppError::LockError)? = Some(hash.into());
        Ok(())
    }
    fn delete(&self) -> AppResult<()> {
        self.up()?;
        *self.0.pin.lock().map_err(|_| AppError::LockError)? = None;
        Ok(())
    }
    fn is_unavailable(&self) -> bool {
        self.0.down.load(Ordering::Acquire)
    }
}

fn ruta(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("whatsapp-pin-{name}-{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&dir).unwrap();
    dir.join("lock.json")
}
fn servicio(path: &Path, store: &Arc<Llavero>) -> LockService {
    LockService::with_store(path.into(), Box::new(Compartido(Arc::clone(store)))).unwrap()
}
fn caido() -> Arc<Llavero> {
    let store = Arc::new(Llavero::default());
    store.down.store(true, Ordering::Release);
    store
}
fn limpiar(path: &Path) {
    fs::remove_dir_all(path.parent().unwrap()).unwrap();
}

#[test]
fn con_pin_activado_y_llavero_caido_sigue_bloqueada() {
    let path = ruta("activado");
    let store = Arc::new(Llavero::default());
    let service = servicio(&path, &store);
    service
        .enable(&mut service.inner.lock().unwrap(), "1234")
        .unwrap();
    assert_eq!(read_state(&path).has_pin, Some(true));
    store.down.store(true, Ordering::Release);
    let restarted = servicio(&path, &store);
    assert!(restarted.status().unwrap().locked);
    assert!(restarted.retry().unwrap().locked);
    assert_eq!(read_state(&path).has_pin, Some(true));
    limpiar(&path);
}

#[test]
fn estado_anterior_sin_el_dato_sigue_bloqueado_y_se_anota_al_responder() {
    let path = ruta("anterior");
    fs::write(&path, br#"{"timeoutMinutes":9,"failures":2}"#).unwrap();
    mark_fresh_install(&path);
    let store = caido();
    let service = servicio(&path, &store);
    assert!(service.status().unwrap().locked);
    assert_eq!(read_state(&path).has_pin, None);
    store.down.store(false, Ordering::Release);
    assert!(!service.retry().unwrap().locked);
    let stored = read_state(&path);
    assert_eq!(stored.has_pin, Some(false));
    assert_eq!((stored.timeout_minutes, stored.failures), (9, 2));
    limpiar(&path);
}

#[test]
fn dato_en_falso_abre_sin_llavero() {
    let path = ruta("falso");
    servicio(&path, &Arc::new(Llavero::default()));
    assert_eq!(read_state(&path).has_pin, Some(false));
    let status = servicio(&path, &caido()).status().unwrap();
    assert!(!status.locked && !status.enabled && status.keyring_unavailable);
    limpiar(&path);
}

#[test]
fn instalacion_nueva_abre_y_una_con_sesion_no() {
    let path = ruta("nueva");
    mark_fresh_install(&path);
    assert!(!servicio(&path, &caido()).status().unwrap().locked);
    fs::remove_file(&path).unwrap();
    fs::create_dir(path.parent().unwrap().join("wa")).unwrap();
    mark_fresh_install(&path);
    assert!(servicio(&path, &caido()).status().unwrap().locked);
    limpiar(&path);
}

#[test]
fn si_el_llavero_rechaza_el_pin_no_queda_anotado() {
    let path = ruta("rechazo");
    let store = Arc::new(Llavero::default());
    let service = servicio(&path, &store);
    store.reject.store(true, Ordering::Release);
    let mut inner = service.inner.lock().unwrap();
    inner.prefs = Preferences::default();
    assert!(service.enable(&mut inner, "1234").is_err());
    assert!(!inner.prefs.enabled);
    assert_eq!(read_state(&path).has_pin, Some(false));
    drop(inner);
    limpiar(&path);
}
