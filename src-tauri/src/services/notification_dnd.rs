//! «No molestar»: hasta una hora concreta o en un horario diario.

use crate::services::notification_details::NotificationDetails;
use std::time::{SystemTime, UNIX_EPOCH};

/// Indica si ahora no se debe avisar. `minute` son los minutos locales del día.
pub fn is_quiet(details: &NotificationDetails, now: u64, minute: u16) -> bool {
    let timed = details.dnd_until.is_some_and(|until| until > now);
    let scheduled = details.dnd_schedule.is_some_and(|s| {
        if s.from < s.to {
            (s.from..s.to).contains(&minute)
        } else {
            minute >= s.from || minute < s.to
        }
    });
    timed || scheduled
}

#[repr(C)]
struct Tm {
    sec: i32,
    min: i32,
    hour: i32,
    mday: i32,
    mon: i32,
    year: i32,
    wday: i32,
    yday: i32,
    isdst: i32,
    gmtoff: std::ffi::c_long,
    zone: *const std::ffi::c_char,
}

extern "C" {
    // `time_t` es un `long` de 64 bits en macOS y en Linux de 64 bits.
    fn localtime_r(time: *const std::ffi::c_long, result: *mut Tm) -> *mut Tm;
}

/// Minuto local del día; sigue los cambios de zona y de horario de verano.
pub fn local_minute(now: u64) -> u16 {
    let time = now as std::ffi::c_long;
    // SAFETY: `Tm` reproduce `struct tm` de glibc y macOS, y ambos punteros son válidos.
    let tm = unsafe {
        let mut tm: Tm = std::mem::zeroed();
        if localtime_r(&time, &mut tm).is_null() {
            return 0;
        }
        tm
    };
    (tm.hour * 60 + tm.min).clamp(0, 1439) as u16
}

/// `is_quiet` con el reloj del equipo.
pub fn quiet_now(details: &NotificationDetails) -> bool {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs());
    is_quiet(details, now, local_minute(now))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::notification_details::Schedule;

    #[test]
    fn timed_and_overnight_schedule() {
        let mut details = NotificationDetails::default();
        assert!(!is_quiet(&details, 100, 0));
        details.dnd_until = Some(101);
        assert!(is_quiet(&details, 100, 0));
        assert!(!is_quiet(&details, 101, 0));
        details.dnd_schedule = Some(Schedule {
            from: 1380,
            to: 420,
        });
        assert!(is_quiet(&details, 200, 1400) && is_quiet(&details, 200, 10));
        assert!(!is_quiet(&details, 200, 420) && !is_quiet(&details, 200, 720));
        details.dnd_schedule = Some(Schedule { from: 60, to: 120 });
        assert!(is_quiet(&details, 200, 60) && !is_quiet(&details, 200, 120));
    }

    #[test]
    fn local_minute_is_within_the_day() {
        assert!(local_minute(1_800_000_000) < 1440);
    }
}
