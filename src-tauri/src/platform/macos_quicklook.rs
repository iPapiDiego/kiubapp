//! Miniatura de la primera página de un documento con QuickLook Thumbnailing.
//!
//! Se ejecuta fuera del hilo principal, con un máximo de dos generaciones a la
//! vez, plazo propio y salida a un archivo temporal que el llamador publica en
//! `wa-media` solo si sigue siendo válido. Nunca recibe rutas desde la interfaz:
//! el llamador las deriva del chat y el id del mensaje.

use block2::RcBlock;
use objc2::AnyThread;
use objc2_core_foundation::CGSize;
use objc2_foundation::{NSError, NSString, NSURL};
use objc2_quick_look_thumbnailing::{
    QLThumbnailGenerationRequest, QLThumbnailGenerationRequestRepresentationTypes,
    QLThumbnailGenerator,
};
use objc2_uniform_type_identifiers::UTType;
use std::path::Path;
use std::sync::{Condvar, Mutex};
use std::time::{Duration, Instant};

const MAX_CONCURRENT: usize = 2;
/// Tamaño de la vista previa (la tarjeta mide 340 px; se pide algo más para retina).
const THUMB_WIDTH: f64 = 640.0;
const THUMB_HEIGHT: f64 = 400.0;

struct Gate {
    active: Mutex<usize>,
    ready: Condvar,
}

static GATE: Gate = Gate {
    active: Mutex::new(0),
    ready: Condvar::new(),
};

struct Permit;

impl Drop for Permit {
    fn drop(&mut self) {
        let mut active = GATE
            .active
            .lock()
            .unwrap_or_else(|poison| poison.into_inner());
        *active = active.saturating_sub(1);
        GATE.ready.notify_one();
    }
}

fn acquire(deadline: Instant) -> Option<Permit> {
    let mut active = GATE
        .active
        .lock()
        .unwrap_or_else(|poison| poison.into_inner());
    loop {
        if *active < MAX_CONCURRENT {
            *active += 1;
            return Some(Permit);
        }
        let now = Instant::now();
        if now >= deadline {
            return None;
        }
        let waited = GATE.ready.wait_timeout(active, deadline - now);
        let (guard, timeout) = match waited {
            Ok(pair) => pair,
            Err(poison) => poison.into_inner(),
        };
        active = guard;
        if timeout.timed_out() && *active >= MAX_CONCURRENT {
            return None;
        }
    }
}

fn file_type(
    mime: Option<&str>,
    extension: Option<&str>,
) -> Option<objc2::rc::Retained<UTType>> {
    if let Some(mime) = mime.filter(|value| !value.is_empty()) {
        if let Some(kind) = UTType::typeWithMIMEType(&NSString::from_str(mime)) {
            return Some(kind);
        }
    }
    extension
        .filter(|value| !value.is_empty())
        .and_then(|ext| UTType::typeWithFilenameExtension(&NSString::from_str(ext)))
}

/// Genera la miniatura PNG en `output` con un plazo total. Devuelve error si no
/// hay cupo, QuickLook falla o se agota el tiempo; el llamador limpia `output`.
pub(crate) fn generate(
    input: &Path,
    output: &Path,
    mime: Option<&str>,
    extension: Option<&str>,
    timeout: Duration,
) -> Result<(), ()> {
    if timeout.is_zero() {
        return Err(());
    }
    let deadline = Instant::now() + timeout;
    let _permit = acquire(deadline).ok_or(())?;
    let input = input.to_str().ok_or(())?;
    let output = output.to_str().ok_or(())?;
    let input_url = NSURL::fileURLWithPath(&NSString::from_str(input));
    let output_url = NSURL::fileURLWithPath(&NSString::from_str(output));
    let png = UTType::typeWithIdentifier(&NSString::from_str("public.png")).ok_or(())?;
    let size = CGSize {
        width: THUMB_WIDTH,
        height: THUMB_HEIGHT,
    };
    let kinds = QLThumbnailGenerationRequestRepresentationTypes::Thumbnail
        | QLThumbnailGenerationRequestRepresentationTypes::LowQualityThumbnail
        | QLThumbnailGenerationRequestRepresentationTypes::Icon;
    // SAFETY: el request se inicializa con un NSURL de archivo existente, tamaño
    // y escala positivos y flags válidos; los objetos viven hasta cancelar o recibir.
    let request = unsafe {
        QLThumbnailGenerationRequest::initWithFileAtURL_size_scale_representationTypes(
            QLThumbnailGenerationRequest::alloc(),
            &input_url,
            size,
            1.0,
            kinds,
        )
    };
    if let Some(kind) = file_type(mime, extension) {
        // SAFETY: `kind` es un UTType válido obtenido del sistema.
        unsafe { request.setContentType(Some(&kind)) };
    }
    let (tx, rx) = std::sync::mpsc::sync_channel(1);
    let completion = RcBlock::new(move |error: *mut NSError| {
        let _ = tx.try_send(error.is_null());
    });
    // SAFETY: `sharedGenerator`, el request y el bloque son válidos; QuickLook
    // copia el bloque y llama al completion una sola vez.
    let generator = unsafe { QLThumbnailGenerator::sharedGenerator() };
    // SAFETY: los objetos son válidos durante la llamada y el bloque captura un
    // canal cuyos envíos tardíos se ignoran si ya se agotó el plazo.
    unsafe {
        generator
            .saveBestRepresentationForRequest_toFileAtURL_asContentType_completionHandler(
                &request,
                &output_url,
                &png,
                &completion,
            );
    }
    let remaining = deadline.saturating_duration_since(Instant::now());
    match rx.recv_timeout(remaining) {
        Ok(true) => Ok(()),
        _ => {
            // SAFETY: el request sigue vivo en este ámbito.
            unsafe { generator.cancelRequest(&request) };
            Err(())
        }
    }
}
