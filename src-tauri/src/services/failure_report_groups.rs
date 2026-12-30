//! Agrupación de fallos repetidos y nombres cerrados de órdenes del puente.
//!
//! Un código que se repite no desplaza a los demás: se guarda una entrada por
//! código (y nombre de orden, si es una orden rechazada) con su número de
//! repeticiones y el primer y último instante. El informe los muestra juntos.

use super::commands::BridgeCommand;
use super::{FailureCode, RawFailure, MAX_FAILURES};
use std::fmt::Write as _;
use std::sync::Mutex;

const MAX_GROUPS: usize = MAX_FAILURES;
const MAX_COUNT: u64 = 100_000;
const MAX_EXPANDED: usize = 10_000;
const REJECTED_PREFIX: &str = "bridge_rejected:";

fn parse_code(raw: &str) -> (FailureCode, Option<BridgeCommand>) {
    if let Some(rest) = raw.strip_prefix(REJECTED_PREFIX) {
        return match BridgeCommand::parse(rest) {
            Some(command) => (FailureCode::BridgeRejected, Some(command)),
            None => (FailureCode::Other, None),
        };
    }
    (super::failure_code_from(raw), None)
}

fn encoded_code(code: FailureCode, command: Option<BridgeCommand>) -> String {
    match (code, command) {
        (FailureCode::BridgeRejected, Some(command)) => {
            format!("{REJECTED_PREFIX}{}", command.as_str())
        }
        _ => code.as_str().to_string(),
    }
}

#[derive(Debug, Clone)]
struct Entry {
    code: FailureCode,
    command: Option<BridgeCommand>,
    count: u64,
    first_hour: u64,
    last_hour: u64,
}

/// Registro en memoria agrupado por código (y orden rechazada), con tope de grupos.
#[derive(Default)]
pub struct FailureLog {
    entries: Mutex<Vec<Entry>>,
}

impl FailureLog {
    pub fn new() -> Self {
        Self::default()
    }

    fn push(&self, code: FailureCode, command: Option<BridgeCommand>, unix_secs: u64) {
        let hour = unix_secs - (unix_secs % 3600);
        let mut entries = self
            .entries
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if let Some(entry) = entries
            .iter_mut()
            .find(|entry| entry.code == code && entry.command == command)
        {
            entry.count = entry.count.saturating_add(1).min(MAX_COUNT);
            entry.first_hour = entry.first_hour.min(hour);
            entry.last_hour = entry.last_hour.max(hour);
            return;
        }
        if entries.len() >= MAX_GROUPS {
            entries.remove(0);
        }
        entries.push(Entry {
            code,
            command,
            count: 1,
            first_hour: hour,
            last_hour: hour,
        });
    }

    /// Registra un código venido de la interfaz o de un clasificador interno.
    pub fn record_at(&self, raw_code: &str, unix_secs: u64) {
        let (code, command) = parse_code(raw_code);
        self.push(code, command, unix_secs);
    }

    /// Registra un código ya validado.
    pub fn record_code_at(&self, code: FailureCode, unix_secs: u64) {
        self.push(code, None, unix_secs);
    }

    /// Registra una orden rechazada; su nombre se valida contra la lista cerrada.
    pub fn record_bridge_at(&self, cmd: &str, unix_secs: u64) {
        self.push(
            FailureCode::BridgeRejected,
            BridgeCommand::parse(cmd),
            unix_secs,
        );
    }

    /// Vista en crudo agrupable por el generador del informe.
    pub fn entries_raw(&self) -> Vec<RawFailure> {
        let entries = self
            .entries
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let mut out = Vec::new();
        // Primero una muestra de cada grupo: así una repetición enorme nunca
        // deja fuera del informe a los demás fallos.
        for entry in entries.iter() {
            if out.len() >= MAX_EXPANDED {
                return out;
            }
            out.push(RawFailure {
                code: encoded_code(entry.code, entry.command),
                hour: super::time::utc_hour(entry.first_hour),
            });
        }
        for entry in entries.iter() {
            let extra = usize::try_from(entry.count.saturating_sub(1)).unwrap_or(usize::MAX);
            let code = encoded_code(entry.code, entry.command);
            for _ in 0..extra {
                if out.len() >= MAX_EXPANDED {
                    return out;
                }
                out.push(RawFailure {
                    code: code.clone(),
                    hour: super::time::utc_hour(entry.last_hour),
                });
            }
        }
        out
    }

    /// Número de grupos de fallos guardados ahora mismo (nunca más de 50).
    pub fn len(&self) -> usize {
        self.entries
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .len()
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}

struct ReportGroup {
    code: FailureCode,
    command: Option<BridgeCommand>,
    count: u64,
    first: Option<String>,
    last: Option<String>,
}

fn hour_of(raw: &str) -> Option<String> {
    super::time::valid_hour(raw).then(|| raw.to_string())
}

fn update_range(group: &mut ReportGroup, hour: Option<String>) {
    let Some(hour) = hour else { return };
    if group.first.as_ref().is_none_or(|first| hour < *first) {
        group.first = Some(hour.clone());
    }
    if group.last.as_ref().is_none_or(|last| hour > *last) {
        group.last = Some(hour);
    }
}

pub(super) fn write_failures(text: &mut String, failures: &[RawFailure]) {
    if failures.is_empty() {
        let _ = writeln!(text, "Fallos recientes: ninguno");
        return;
    }
    let mut groups: Vec<ReportGroup> = Vec::new();
    for failure in failures {
        let (code, command) = parse_code(&failure.code);
        let hour = hour_of(&failure.hour);
        if let Some(group) = groups
            .iter_mut()
            .find(|group| group.code == code && group.command == command)
        {
            group.count = group.count.saturating_add(1).min(MAX_COUNT);
            update_range(group, hour);
            continue;
        }
        let mut group = ReportGroup {
            code,
            command,
            count: 1,
            first: None,
            last: None,
        };
        update_range(&mut group, hour);
        groups.push(group);
    }
    if groups.len() > MAX_GROUPS {
        groups.drain(0..groups.len() - MAX_GROUPS);
    }
    let _ = writeln!(text, "Fallos recientes:");
    for group in groups {
        let code = group.code.as_str();
        let first = group.first.as_deref().unwrap_or("hora-desconocida");
        let last = group.last.as_deref().unwrap_or("hora-desconocida");
        if group.count == 1 {
            let _ = write!(text, "- {first} · {code}");
        } else {
            let _ = write!(text, "- {code} × {}, entre {first} y {last}", group.count);
        }
        if let Some(command) = group.command {
            let _ = write!(text, " · orden: {}", command.as_str());
        }
        let _ = writeln!(text);
    }
}

pub(super) fn bridge_failure_code(error: &crate::services::wa_bridge::BridgeError) -> FailureCode {
    use crate::services::wa_bridge::BridgeError;
    match error {
        BridgeError::Unavailable => FailureCode::BridgeUnavailable,
        BridgeError::Timeout => FailureCode::BridgeTimeout,
        BridgeError::Rejected => FailureCode::BridgeRejected,
        BridgeError::Unsupported => FailureCode::BridgeUnsupported,
        BridgeError::MediaGone => FailureCode::MediaGone,
        BridgeError::MediaPhoneUnreachable => FailureCode::MediaPhoneUnreachable,
        BridgeError::MediaUnsupportedFormat => FailureCode::MediaUnsupportedFormat,
        BridgeError::MediaTooLarge => FailureCode::MediaTooLarge,
        BridgeError::MediaOffline => FailureCode::MediaOffline,
        BridgeError::LocalDelete => FailureCode::LocalDeleteFailed,
    }
}
