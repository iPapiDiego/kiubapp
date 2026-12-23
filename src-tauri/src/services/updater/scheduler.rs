//! Un solo temporizador largo: al abrir, cada 24 h y al volver o desbloquear.
//!
//! La fecha se compara con el reloj de pared porque el temporizador no avanza
//! con el equipo suspendido; el aviso de reactivación lo vuelve a evaluar.
use super::{
    auto::{blocker, AutoOutcome, Blocker},
    now_ms, UpdaterPhase, UpdaterService, UpdaterStatus, CHECK_INTERVAL_MS,
};
use std::{sync::atomic::Ordering, time::Duration};
use tauri::{AppHandle, Listener, Manager, Runtime};

const STARTUP_DELAY: Duration = Duration::from_secs(30);
const HOUR_MS: u64 = 60 * 60 * 1000;
/// Espera si hay una llamada, grabación o envío.
const BUSY_RETRY_MS: u64 = 15 * 60 * 1000;
/// Reintentos por falta de red antes de volver a la espera de un día.
const OFFLINE_RETRIES: u8 = 3;

#[derive(Default)]
pub(super) struct Schedule {
    retry_at: Option<u64>,
    offline: u8,
    /// Lo que GitHub pidió esperar en el último límite de peticiones.
    pub(super) limited_ms: u64,
}

/// Resultado de un ciclo y cuánto dormir después.
#[derive(Debug, PartialEq, Eq)]
pub(crate) struct Cycle {
    pub(crate) wait: Duration,
    pub(crate) outcome: AutoOutcome,
}
fn rest(ms: u64) -> Cycle {
    Cycle {
        wait: Duration::from_millis(ms.clamp(1_000, CHECK_INTERVAL_MS)),
        outcome: AutoOutcome::Skipped,
    }
}

impl UpdaterService {
    /// Arranca el único bucle de búsqueda automática.
    pub fn schedule_checks(&self, app: AppHandle) {
        let (waker, mut wakes) = tauri::async_runtime::channel::<()>(1);
        if let Ok(mut slot) = self.auto.waker.lock() {
            *slot = Some(waker);
        }
        let unlocked = app.clone();
        app.listen_any("app-lock-changed", move |_| {
            unlocked.state::<UpdaterService>().wake();
        });
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(STARTUP_DELAY).await;
            loop {
                let service = app.state::<UpdaterService>();
                let cycle = service.run_cycle(&app, now_ms()).await;
                if let AutoOutcome::Installed(version) = &cycle.outcome {
                    service.announce(&app, version);
                }
                // Despertar antes solo adelanta la comprobación de la fecha.
                let _ = tokio::time::timeout(cycle.wait, wakes.recv()).await;
            }
        });
    }
    /// Reevalúa ya si toca buscar (reactivación, desbloqueo o ajuste nuevo).
    pub fn wake(&self) {
        if let Ok(slot) = self.auto.waker.lock() {
            if let Some(waker) = slot.as_ref() {
                let _ = waker.try_send(());
            }
        }
    }
    /// Instala lo ya encontrado y avisa; lo usan la búsqueda manual y los ajustes.
    pub(crate) async fn install_in_background(&self, app: &AppHandle) {
        if let AutoOutcome::Installed(version) = self.auto_install(app).await {
            self.announce(app, &version);
        }
    }
    fn announce(&self, app: &AppHandle, version: &str) {
        if !self.claim_notification(version) {
            return;
        }
        if let Some(notifications) =
            app.try_state::<crate::services::notifications::NotificationService>()
        {
            notifications.update_ready(app);
        }
    }
    /// `true` solo la primera vez para cada versión, también entre arranques.
    pub(crate) fn claim_notification(&self, version: &str) -> bool {
        let Ok(mut inner) = self.lock_inner() else {
            return false;
        };
        if inner.prefs.notified_version.as_deref() == Some(version) {
            return false;
        }
        inner.prefs.notified_version = Some(version.to_string());
        super::store::write_preferences(&self.path, &inner.prefs).is_ok()
    }
    fn due_at(&self, status: &UpdaterStatus, now: u64) -> u64 {
        if let Some(retry) = self.auto.schedule.lock().ok().and_then(|s| s.retry_at) {
            return retry;
        }
        match status.last_checked_at {
            // Una fecha futura no es fiable: cuenta como vencida.
            Some(last) if last <= now.saturating_add(HOUR_MS) => last + CHECK_INTERVAL_MS,
            _ => now,
        }
    }
    fn retry_in(&self, now: u64, delay: u64) -> Cycle {
        if let Ok(mut schedule) = self.auto.schedule.lock() {
            schedule.retry_at = Some(now + delay);
        }
        rest(delay)
    }
    fn after_failure(&self, now: u64, code: &str) -> Cycle {
        if code == "updater_rate_limited" {
            let wait = self.auto.schedule.lock().map_or(HOUR_MS, |s| s.limited_ms);
            return self.retry_in(now, wait);
        }
        let offline = code == "updater_offline";
        let hourly = self.auto.schedule.lock().is_ok_and(|mut schedule| {
            schedule.offline = if offline {
                schedule.offline.saturating_add(1)
            } else {
                0
            };
            offline && schedule.offline <= OFFLINE_RETRIES
        });
        self.retry_in(now, if hourly { HOUR_MS } else { CHECK_INTERVAL_MS })
    }
    fn settled(&self, outcome: AutoOutcome) -> Cycle {
        if let Ok(mut schedule) = self.auto.schedule.lock() {
            *schedule = Schedule::default();
        }
        Cycle {
            outcome,
            ..rest(CHECK_INTERVAL_MS)
        }
    }
    /// Un paso del bucle: busca si toca y, si está activado, instala.
    pub(crate) async fn run_cycle<R: Runtime>(&self, app: &AppHandle<R>, now: u64) -> Cycle {
        let Ok(status) = self.snapshot() else {
            return rest(CHECK_INTERVAL_MS);
        };
        // Sin clave o sin búsqueda activada no se hace nada; el permiso es opcional.
        if !status.configured || !status.check_on_startup {
            return rest(CHECK_INTERVAL_MS);
        }
        if self.pending_restart() {
            return rest(CHECK_INTERVAL_MS);
        }
        let due = self.due_at(&status, now);
        if now < due {
            return rest(due - now);
        }
        match blocker(app) {
            // El desbloqueo despierta el bucle.
            Some(Blocker::Locked) => return rest(CHECK_INTERVAL_MS),
            Some(_) => return self.retry_in(now, BUSY_RETRY_MS),
            None => {}
        }
        if self.busy.load(Ordering::Acquire) {
            return self.retry_in(now, BUSY_RETRY_MS);
        }
        let checked = self.check_and_emit(app, false).await;
        if checked.phase == UpdaterPhase::Error {
            let code = checked.error.map(|info| info.code).unwrap_or_default();
            return self.after_failure(now, &code);
        }
        match self.auto_install(app).await {
            AutoOutcome::Blocked(Blocker::Locked) => rest(CHECK_INTERVAL_MS),
            AutoOutcome::Blocked(reason) => Cycle {
                outcome: AutoOutcome::Blocked(reason),
                ..self.retry_in(now, BUSY_RETRY_MS)
            },
            AutoOutcome::Failed(code) => Cycle {
                outcome: AutoOutcome::Failed(code.clone()),
                ..self.after_failure(now, &code)
            },
            outcome => self.settled(outcome),
        }
    }
    /// Al salir, deja terminar una sustitución en curso (en AppImage no es atómica).
    pub fn wait_for_install(&self, limit: Duration) {
        let deadline = std::time::Instant::now() + limit;
        while std::time::Instant::now() < deadline
            && self
                .lock_inner()
                .is_ok_and(|inner| inner.phase == UpdaterPhase::Installing)
        {
            std::thread::sleep(Duration::from_millis(50));
        }
    }
}
