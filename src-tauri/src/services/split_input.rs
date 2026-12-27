//! Reglas de entrada de dos paneles: posición del arrastre y alcance de soltado.

/// Unidades que llegan en `DragDropEvent::position` de Tauri.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PointUnits {
    /// Puntos lógicos (CSS) de la vista, sin escala de pantalla.
    Logical,
    /// Píxeles físicos que deben dividirse por la escala de pantalla.
    Physical,
}

/// Unidades que entrega wry 0.58.2 en cada plataforma soportada:
/// - macOS (`wry-0.58.2/src/wkwebview/drag_drop.rs:74-76,91-93,119-121`):
///   `NSDraggingInfo::draggingLocation` y `NSView::frame` están en puntos
///   lógicos, aunque `tauri-runtime-wry` los envuelva en `PhysicalPosition`.
/// - Linux/WebKitGTK (`wry-0.58.2/src/webkitgtk/drag_drop.rs:94-96,106-114`):
///   `connect_drag_motion`/`connect_drag_drop` dan coordenadas del widget GTK
///   en píxeles lógicos (CSS) independientes de la escala.
/// - Windows/WebView2 (`wry-0.58.2/src/webview2/drag_drop.rs:263-264,314-315`):
///   `ScreenToClient` devuelve píxeles físicos del cliente.
pub fn drag_units() -> PointUnits {
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    {
        PointUnits::Logical
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        PointUnits::Physical
    }
}

/// Convierte la posición recibida a píxeles CSS de la vista; `None` si no es válida.
pub fn css_point(x: f64, y: f64, scale: f64, units: PointUnits) -> Option<(f64, f64)> {
    if !x.is_finite() || !y.is_finite() {
        return None;
    }
    match units {
        PointUnits::Logical => Some((x, y)),
        PointUnits::Physical => {
            if !scale.is_finite() || scale <= 0.0 {
                return None;
            }
            let css_x = x / scale;
            let css_y = y / scale;
            (css_x.is_finite() && css_y.is_finite()).then_some((css_x, css_y))
        }
    }
}

/// Resultado de decidir un soltado a partir del estado del puente.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DropDecision {
    /// Se añade el lote al chat del alcance.
    Accept,
    /// No se hace nada ni se avisa (inactivo, o un panel sin chat).
    Ignore,
    /// Dos paneles sin destino confirmado todavía.
    RejectNotReady,
    /// Dos paneles con destino en otro chat.
    RejectOtherChat,
}

/// Decisión pura del `Drop`: con un panel vale el alcance como en HEAD; con
/// dos exige que el chat bajo el puntero ya haya llegado y coincida.
pub fn decide_drop(
    active: bool,
    two_panels: bool,
    scope_chat: Option<&str>,
    pending: usize,
    pointer_chat: Option<&str>,
) -> DropDecision {
    if !active {
        return DropDecision::Ignore;
    }
    let Some(scope) = scope_chat else {
        return if two_panels {
            DropDecision::RejectNotReady
        } else {
            DropDecision::Ignore
        };
    };
    if !two_panels {
        return DropDecision::Accept;
    }
    match pointer_chat {
        None => DropDecision::RejectNotReady,
        Some(pointer) => {
            if accepts_drop(Some(scope), pending, Some(pointer)) {
                DropDecision::Accept
            } else {
                DropDecision::RejectOtherChat
            }
        }
    }
}

/// Un soltado solo se acepta si el chat bajo el puntero ya llegó y coincide
/// con el alcance actual; así nunca cae en el lote de otro chat.
pub fn accepts_drop(scope_chat: Option<&str>, pending: usize, pointer_chat: Option<&str>) -> bool {
    let (Some(scope), Some(pointer)) = (scope_chat, pointer_chat) else {
        return false;
    };
    // Con lote pendiente o vacío manda la misma regla: el destino es el dueño.
    let _ = pending;
    scope == pointer
}

/// Una grabación sobrevive si su panel sigue existiendo: con dos paneles manda
/// `voice_chat` (el chat de la grabación); sin él, la regla de siempre.
pub fn keeps_voice(
    recording_chat: &str,
    active_chat: Option<&str>,
    voice_chat: Option<&str>,
) -> bool {
    match voice_chat {
        Some(chat) => chat == recording_chat,
        None => active_chat == Some(recording_chat),
    }
}

#[cfg(test)]
#[path = "split_input_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "split_input_drop_tests.rs"]
mod drop_tests;
