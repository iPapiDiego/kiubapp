//! Reloj de vblank para WebKit con «Fluidez alta». NVIDIA sin `nvidia_drm.vblank=1` responde
//! «no soportado» a `drmWaitVBlank` y WebKitGTK < 2.55.2 cae a un temporizador de 60 Hz.
//!
//! El binario exporta `drmWaitVBlank` (ver `build.rs`): WebKit, que espera el vblank en este
//! proceso, llega aquí. Siempre se llama primero a la de libdrm y, si funciona o falla por otra
//! causa, se devuelve tal cual. Los procesos hijos no heredan nada.

use std::ffi::{c_char, c_int, c_long, c_void};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::OnceLock;
use std::time::{Duration, Instant};

/// Cero mientras no está activa: la función solo delega.
static HZ: AtomicU32 = AtomicU32::new(0);

const EOPNOTSUPP: i32 = 95;
/// Bits de `drmVBlankSeqType`.
const RELATIVE: u32 = 0x1;
const EVENT: u32 = 0x0400_0000;

/// Forma de respuesta de `drmVBlank` (la petición comparte los dos primeros campos).
#[repr(C)]
pub struct VBlank {
    kind: u32,
    sequence: u32,
    tv_sec: c_long,
    tv_usec: c_long,
}

type Wait = unsafe extern "C" fn(c_int, *mut VBlank) -> c_int;

extern "C" {
    fn dlsym(handle: *mut c_void, symbol: *const c_char) -> *mut c_void;
}

fn libdrm() -> Option<Wait> {
    static REAL: OnceLock<Option<Wait>> = OnceLock::new();
    *REAL.get_or_init(|| {
        const NEXT: *mut c_void = -1_isize as *mut c_void;
        // SAFETY: símbolo de libdrm con esa firma; `NEXT` salta nuestra propia definición.
        unsafe {
            let symbol = dlsym(NEXT, c"drmWaitVBlank".as_ptr());
            (!symbol.is_null()).then(|| std::mem::transmute::<*mut c_void, Wait>(symbol))
        }
    })
}

fn unsupported() -> bool {
    std::io::Error::last_os_error().raw_os_error() == Some(EOPNOTSUPP)
}

/// Pregunta a la tarjeta NVIDIA, antes de decidir nada, si sabe esperar un vblank.
pub fn driver_lacks_vblank() -> bool {
    use std::os::fd::AsRawFd;
    let Some(real) = libdrm() else { return false };
    (0..8).any(|card| {
        let driver = std::fs::read_link(format!("/sys/class/drm/card{card}/device/driver"));
        if !driver.is_ok_and(|d| d.ends_with("nvidia")) {
            return false;
        }
        let device = std::fs::OpenOptions::new()
            .read(true)
            .write(true)
            .open(format!("/dev/dri/card{card}"));
        device.is_ok_and(|device| {
            let mut request = VBlank {
                kind: RELATIVE,
                sequence: 1,
                tv_sec: 0,
                tv_usec: 0,
            };
            // SAFETY: descriptor abierto y estructura con el tamaño de `drmVBlank`.
            unsafe { real(device.as_raw_fd(), &mut request) != 0 && unsupported() }
        })
    })
}

/// Desde aquí se emula a `hz` cuando la real responde «no soportado».
pub fn arm(hz: u32) {
    HZ.store(hz, Ordering::Relaxed);
}

/// Duerme hasta el siguiente múltiplo del periodo y devuelve su número.
fn next_tick(hz: u32) -> u32 {
    static START: OnceLock<Instant> = OnceLock::new();
    let start = *START.get_or_init(Instant::now);
    let period = 1_000_000_000 / u128::from(hz);
    let now = start.elapsed().as_nanos();
    let tick = now / period + 1;
    std::thread::sleep(Duration::from_nanos((tick * period - now) as u64));
    tick as u32
}

/// # Safety
/// Mismo contrato que la de libdrm: `vbl` apunta a un `drmVBlank` válido.
#[no_mangle]
pub unsafe extern "C" fn drmWaitVBlank(fd: c_int, vbl: *mut VBlank) -> c_int {
    let Some(real) = libdrm() else { return -1 };
    // La petición se lee antes: libdrm la reescribe aunque falle.
    // SAFETY: si no es nulo, apunta a un `drmVBlank` válido.
    let asked = (!vbl.is_null()).then(|| unsafe { ((*vbl).kind, (*vbl).sequence) });
    // SAFETY: se delega con los mismos argumentos.
    let result = unsafe { real(fd, vbl) };
    let hz = HZ.load(Ordering::Relaxed);
    let Some((kind, sequence)) = asked else {
        return result;
    };
    if result == 0 || hz == 0 || !unsupported() {
        return result;
    }
    match emulation(kind, sequence) {
        Emulation::None => result,
        Emulation::Query => 0,
        Emulation::Wait => {
            // SAFETY: no es nulo (`asked`) y lo garantiza quien llama.
            unsafe { (*vbl).sequence = next_tick(hz) };
            0
        }
    }
}

#[derive(Debug, PartialEq)]
enum Emulation {
    /// Se devuelve el fallo real.
    None,
    /// Secuencia 0: WebKit pregunta si hay vblank antes de crear su reloj; no espera.
    Query,
    Wait,
}

/// La consulta y las esperas; las peticiones de evento no. Un reloj que ya se creó no puede
/// recibir un fallo después: la página dejaría de pintar.
fn emulation(kind: u32, sequence: u32) -> Emulation {
    match () {
        () if kind & EVENT != 0 => Emulation::None,
        () if sequence == 0 => Emulation::Query,
        () => Emulation::Wait,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn atiende_la_consulta_y_las_esperas_de_webkit() {
        assert_eq!(emulation(0, 0), Emulation::Query);
        assert_eq!(emulation(RELATIVE, 1), Emulation::Wait);
        assert_eq!(emulation(0, 1), Emulation::Wait);
        assert_eq!(emulation(RELATIVE | EVENT, 1), Emulation::None);
    }

    #[test]
    fn sin_activar_solo_delega() {
        let mut request = VBlank {
            kind: 0,
            sequence: 0,
            tv_sec: 0,
            tv_usec: 0,
        };
        // SAFETY: estructura válida; el descriptor -1 hace fallar a la real sin efectos.
        assert_ne!(unsafe { drmWaitVBlank(-1, &mut request) }, 0);
    }
}
