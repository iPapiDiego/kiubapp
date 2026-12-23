//! Tiempo fuera de la ventana, medido también con el reloj de pared.
use std::time::{Duration, Instant, SystemTime};

/// Momento en que la ventana perdió el foco.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) struct Away {
    pub(super) at: Instant,
    pub(super) wall: SystemTime,
}
impl Away {
    pub(super) fn now() -> Self {
        Self {
            at: Instant::now(),
            wall: SystemTime::now(),
        }
    }
    /// `Instant` no avanza con el equipo suspendido y la hora del sistema puede
    /// cambiar: basta con que uno de los dos relojes cumpla el plazo. Una hora
    /// anterior a la de salida no es fiable y cuenta como plazo cumplido.
    pub(super) fn expired(&self, delay: Duration, now: Instant, wall: SystemTime) -> bool {
        now.saturating_duration_since(self.at) >= delay
            || wall
                .duration_since(self.wall)
                .map_or(true, |elapsed| elapsed >= delay)
    }
}
