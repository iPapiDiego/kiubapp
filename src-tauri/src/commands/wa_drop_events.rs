//! Eventos de arrastre: posición CSS del puntero, freno de `Over`, alcance y
//! rechazo de un soltado que no coincide con su chat.
use super::drop_files::{load_items, BatchLoad};
use super::DroppedFiles;
use crate::services::split_input::{css_point, decide_drop, drag_units, DropDecision};
use serde_json::json;
use std::path::PathBuf;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, Webview};

/// Mínimo entre avisos `Over` al puente (20 Hz).
const OVER_INTERVAL: Duration = Duration::from_millis(50);

fn unlocked(app: &AppHandle) -> bool {
    app.state::<crate::services::lock::LockService>()
        .status()
        .is_ok_and(|v| !v.locked)
}

fn point_for(view: &Webview, position: &tauri::PhysicalPosition<f64>) -> Option<(f64, f64)> {
    let scale = view.window().scale_factor().unwrap_or(1.0);
    css_point(position.x, position.y, scale, drag_units())
}

fn emit_drag(app: &AppHandle, active: bool, point: Option<(f64, f64)>) {
    let payload = match (active, point) {
        (true, Some((x, y))) => json!({"active": true, "x": x, "y": y}),
        _ => json!({"active": false}),
    };
    let _ = app.emit_to("shell", "wa://drag-state", payload);
}

/// Emite el estado del arrastre en píxeles CSS de la vista y valida el soltado.
pub fn capture_drop(view: &Webview, event: &tauri::WebviewEvent) {
    if view.label() != "shell" {
        return;
    }
    let tauri::WebviewEvent::DragDrop(event) = event else {
        return;
    };
    let app = view.app_handle();
    if !unlocked(app) {
        return;
    }
    match event {
        tauri::DragDropEvent::Enter { position, .. } => {
            {
                let files = app.state::<DroppedFiles>();
                let mut state = files.lock();
                // Un destino de un arrastre anterior no vale para este.
                state.set_pointer(None);
                state.drag_emitted = Some(Instant::now());
            }
            if let Some(point) = point_for(view, position) {
                emit_drag(app, true, Some(point));
            }
        }
        tauri::DragDropEvent::Over { position } => {
            let allowed = {
                let files = app.state::<DroppedFiles>();
                let mut state = files.lock();
                state.over_allowed(Instant::now(), OVER_INTERVAL)
            };
            if !allowed {
                return;
            }
            if let Some(point) = point_for(view, position) {
                emit_drag(app, true, Some(point));
            }
        }
        tauri::DragDropEvent::Leave => {
            {
                let files = app.state::<DroppedFiles>();
                let mut state = files.lock();
                state.set_pointer(None);
                state.drag_emitted = None;
            }
            emit_drag(app, false, None);
        }
        tauri::DragDropEvent::Drop { paths, .. } => {
            emit_drag(app, false, None);
            let (decision, scope, pointer) = {
                let files = app.state::<DroppedFiles>();
                let mut state = files.lock();
                let pointer = state.pointer.take();
                state.drag_emitted = None;
                let scope = state.chat.clone();
                let decision = decide_drop(
                    state.active,
                    state.two_panels,
                    scope.as_deref(),
                    state.pending_count(),
                    pointer.as_deref(),
                );
                (decision, scope, pointer)
            };
            match decision {
                DropDecision::Accept => {
                    add_dropped(app.clone(), paths.clone(), scope);
                }
                DropDecision::Ignore => {}
                DropDecision::RejectNotReady | DropDecision::RejectOtherChat => {
                    let reason = if decision == DropDecision::RejectOtherChat {
                        "other_chat"
                    } else {
                        "not_ready"
                    };
                    let _ = app.emit_to(
                        "shell",
                        "wa://drop-rejected",
                        json!({"reason": reason, "chatJid": pointer.or(scope)}),
                    );
                }
            }
        }
        _ => {}
    }
}

/// Carga en segundo plano; se descarta si el lote se vació o la app se bloqueó.
fn add_dropped(app: AppHandle, paths: Vec<PathBuf>, chat: Option<String>) {
    let (rev, room, root) = {
        let files = app.state::<DroppedFiles>();
        let state = files.lock();
        (state.batch_rev, state.room(), state.root())
    };
    tauri::async_runtime::spawn_blocking(move || {
        let loaded: BatchLoad = load_items(&paths, None, room, root.as_deref());
        if !unlocked(&app) {
            return;
        }
        let files = app.state::<DroppedFiles>();
        let mut state = files.lock();
        if !state.active || state.batch_rev != rev {
            return;
        }
        state.add(loaded.items);
        let _ = app.emit_to(
            "shell",
            "wa://files-dropped",
            json!({
                "files": state.list(),
                "chatJid": chat,
                "rejected": loaded.rejected,
                "selected": loaded.selected,
            }),
        );
    });
}

#[cfg(test)]
mod tests {
    use super::super::staging::DropState;

    #[test]
    fn split_panel_mode_clears_the_old_pointer_and_defaults_to_single() {
        let mut state = DropState::default();
        assert!(!state.two_panels);
        state.set_scope(true, Some("a".into()));
        state.set_pointer(Some("b".into()));
        state.set_split_panels(true);
        assert!(state.two_panels);
        assert_eq!(state.pointer, None);
        state.set_pointer(Some("b".into()));
        state.set_split_panels(false);
        assert!(!state.two_panels);
        assert_eq!(state.pointer, None);
    }

    #[test]
    fn purge_clears_the_pointer_but_keeps_the_screen_split_mode() {
        let mut state = DropState::default();
        state.set_scope(true, Some("a".into()));
        state.set_split_panels(true);
        state.set_pointer(Some("b".into()));
        state.purge();
        assert!(state.two_panels);
        assert_eq!(state.pointer, None);
    }
}
