//! Informe de fallos local: solo listas cerradas, sin datos personales ni red.
//!
//! Los fallos se clasifican en su origen (puente, almacén, actualizador y
//! `logger.ts`) contra [`FailureCode`]; lo desconocido se guarda como `other`.
//! El informe vive solo en memoria (últimos 50), se enseña antes de guardar y
//! el archivo que se elige en el diálogo nativo se escribe con permisos `0600`.

use serde::Serialize;
use std::fmt::Write as _;
use std::fs;
use std::path::Path;
use std::sync::OnceLock;
use std::time::{SystemTime, UNIX_EPOCH};

#[path = "failure_report_commands.rs"]
mod commands;
#[path = "failure_report_groups.rs"]
mod groups;
#[path = "failure_report_time.rs"]
mod time;
pub use commands::BridgeCommand;
pub use groups::FailureLog;
use time::valid_version;
#[allow(unused_imports)]
use time::{utc_hour, valid_hour};

/// Tope de fallos recientes (grupos distintos) que se conservan en memoria.
pub const MAX_FAILURES: usize = 50;

macro_rules! failure_codes {
    ($($variant:ident => $name:literal),+ $(,)?) => {
        /// Códigos estáticos admitidos en el informe; nunca texto libre.
        #[derive(Debug, Clone, Copy, PartialEq, Eq)]
        pub enum FailureCode {
            $($variant),+
        }
        impl FailureCode {
            /// Todos los códigos permitidos, incluido `other`.
            pub const ALL: &'static [FailureCode] = &[$(FailureCode::$variant),+];
            /// Nombre estático que se escribe en el informe.
            pub fn as_str(self) -> &'static str {
                match self {
                    $(FailureCode::$variant => $name),+
                }
            }
            /// Valida un código venido de la interfaz o de un clasificador interno.
            pub fn from_interface(value: &str) -> Self {
                match value {
                    $($name => FailureCode::$variant,)+
                    _ => FailureCode::Other,
                }
            }
        }
    };
}

failure_codes! {
    Other => "other",
    BridgeUnavailable => "bridge_unavailable",
    BridgeTimeout => "bridge_timeout",
    BridgeRejected => "bridge_rejected",
    BridgeUnsupported => "bridge_unsupported",
    MediaGone => "media_gone",
    MediaPhoneUnreachable => "media_phone_unreachable",
    MediaUnsupportedFormat => "media_unsupported_format",
    MediaTooLarge => "media_too_large",
    MediaOffline => "media_offline",
    LocalDeleteFailed => "local_delete_failed",
    Key => "key",
    KeyMissing => "key_missing",
    KeyringUnavailable => "keyring_unavailable",
    KeyInvalid => "key_invalid",
    NoSpace => "no_space",
    Corrupt => "corrupt",
    Conflict => "conflict",
    Busy => "busy",
    BackupFailed => "backup_failed",
    RestoreFailed => "restore_failed",
    StorageStartOverFailed => "storage_start_over_failed",
    UpdaterUnconfigured => "updater_unconfigured",
    UpdaterNoToken => "updater_no_token",
    UpdaterTokenInvalid => "updater_token_invalid",
    UpdaterUnauthorized => "updater_unauthorized",
    UpdaterForbidden => "updater_forbidden",
    UpdaterRateLimited => "updater_rate_limited",
    UpdaterNotFound => "updater_not_found",
    UpdaterOffline => "updater_offline",
    UpdaterInvalidSignature => "updater_invalid_signature",
    UpdaterNoSpace => "updater_no_space",
    UpdaterDevelopment => "updater_development",
    UpdaterNotNewer => "updater_not_newer",
    UpdaterDebManual => "updater_deb_manual",
    UpdaterLocked => "updater_locked",
    UpdaterKeyring => "updater_keyring",
    UpdaterInvalidData => "updater_invalid_data",
    UpdaterInstallFailed => "updater_install_failed",
    UpdaterAuthDismissed => "updater_auth_dismissed",
    UpdaterAuthUnavailable => "updater_auth_unavailable",
    UpdaterPackageBusy => "updater_package_busy",
    UpdaterDependencyMissing => "updater_dependency_missing",
    UpdaterPackageMismatch => "updater_package_mismatch",
    UpdaterNotReady => "updater_not_ready",
    UpdaterBusy => "updater_busy",
    UpdaterNotWritable => "updater_not_writable",
}

macro_rules! closed_codes {
    ($name:ident { $($variant:ident => $text:literal),+ $(,)? }) => {
        #[derive(Debug, Clone, Copy, PartialEq, Eq)]
        enum $name { $($variant),+ }
        impl $name {
            fn as_str(self) -> &'static str {
                match self { $($name::$variant => $text),+ }
            }
            fn parse(value: &str) -> Self {
                match value {
                    $($text => $name::$variant,)+
                    _ => $name::Other,
                }
            }
        }
    };
}

closed_codes!(SystemCode {
    Macos => "macos",
    Linux => "linux",
    Other => "other",
});
closed_codes!(ArchCode {
    Aarch64 => "aarch64",
    X86_64 => "x86_64",
    X86 => "x86",
    Arm => "arm",
    Other => "other",
});
closed_codes!(ThemeCode {
    Light => "light",
    Dark => "dark",
    GrafitoOscuro => "grafito-oscuro",
    Oled => "oled",
    CristalOscuro => "cristal-oscuro",
    CristalPuro => "cristal-puro",
    Macos => "macos",
    Other => "other",
});
closed_codes!(DesktopCode {
    Macos => "macos",
    Gnome => "gnome",
    KdePlasma => "kde-plasma",
    Xfce => "xfce",
    Cinnamon => "cinnamon",
    Mate => "mate",
    Hyprland => "hyprland",
    Sway => "sway",
    Cosmic => "cosmic",
    Lxqt => "lxqt",
    Niri => "niri",
    I3 => "i3",
    Budgie => "budgie",
    Other => "other",
});
closed_codes!(StorageCode {
    Starting => "starting",
    Migrating => "migrating",
    Ready => "ready",
    Key => "key",
    KeyMissing => "key_missing",
    KeyringUnavailable => "keyring_unavailable",
    KeyInvalid => "key_invalid",
    NoSpace => "no_space",
    Corrupt => "corrupt",
    Conflict => "conflict",
    Busy => "busy",
    BackupFailed => "backup_failed",
    RestoreFailed => "restore_failed",
    Other => "other",
});
closed_codes!(ConnectionCode {
    Starting => "starting",
    Unpaired => "unpaired",
    Pairing => "pairing",
    Connecting => "connecting",
    Connected => "connected",
    Disconnected => "disconnected",
    LoggedOut => "logged_out",
    Other => "other",
});

/// Entrada en crudo que acepta el generador; se vuelve a validar entera.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RawFailure {
    pub code: String,
    pub hour: String,
}

/// Datos de entrada del informe; todo campo se valida contra listas cerradas.
#[derive(Debug, Clone, Default)]
pub struct ReportFacts {
    pub version: String,
    pub os: String,
    pub arch: String,
    pub theme: String,
    pub desktop: String,
    pub storage: String,
    pub connection: String,
    pub failures: Vec<RawFailure>,
}

/// Informe listo para mostrar, copiar o guardar; solo contiene texto generado.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FailureReport {
    /// Identificador opaco asignado por `ReportStore::store`.
    pub id: String,
    pub text: String,
}

impl FailureReport {
    /// Genera el texto a partir de hechos que se sanean uno a uno.
    pub fn from_facts(facts: &ReportFacts) -> Self {
        let version = if valid_version(&facts.version) {
            facts.version.as_str()
        } else {
            "unknown"
        };
        let mut text = String::new();
        let _ = writeln!(text, "KiubApp · Informe de fallos");
        let _ = writeln!(text, "Versión: {version}");
        let _ = writeln!(text, "Sistema: {}", SystemCode::parse(&facts.os).as_str());
        let _ = writeln!(
            text,
            "Arquitectura: {}",
            ArchCode::parse(&facts.arch).as_str()
        );
        let _ = writeln!(text, "Tema: {}", ThemeCode::parse(&facts.theme).as_str());
        let _ = writeln!(
            text,
            "Escritorio: {}",
            DesktopCode::parse(&facts.desktop).as_str()
        );
        let _ = writeln!(
            text,
            "Almacén: {}",
            StorageCode::parse(&facts.storage).as_str()
        );
        let _ = writeln!(
            text,
            "Conexión: {}",
            ConnectionCode::parse(&facts.connection).as_str()
        );
        groups::write_failures(&mut text, &facts.failures);
        Self {
            id: String::new(),
            text: text.trim_end().to_string(),
        }
    }
}

/// Valida un código contra la lista cerrada (`other` si no está).
pub(super) fn failure_code_from(raw: &str) -> FailureCode {
    FailureCode::from_interface(raw)
}

static GLOBAL_FAILURES: OnceLock<FailureLog> = OnceLock::new();

/// Registro global en memoria usado por los clasificadores y los comandos.
pub fn global() -> &'static FailureLog {
    GLOBAL_FAILURES.get_or_init(FailureLog::new)
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |duration| duration.as_secs())
}

/// Registra un fallo clasificado en el origen con la hora actual.
pub fn record(raw_code: &str) {
    global().record_at(raw_code, now_secs());
}

/// Registra un fallo ya validado con la hora actual.
pub fn record_code(code: FailureCode) {
    global().record_code_at(code, now_secs());
}

/// Registra un fallo del puente; si es una orden rechazada guarda su nombre estático.
pub fn record_bridge_error(cmd: &str, error: &crate::services::wa_bridge::BridgeError) {
    if matches!(error, crate::services::wa_bridge::BridgeError::Rejected) {
        global().record_bridge_at(cmd, now_secs());
    } else {
        record_code(groups::bridge_failure_code(error));
    }
}

/// Últimos fallos globales en el formato que consume el informe.
pub fn recent_failures() -> Vec<RawFailure> {
    global().entries_raw()
}

/// Escribe el informe elegido con el diálogo nativo con permisos `0600` en Unix.
pub fn write_private_report(path: &Path, text: &str) -> std::io::Result<()> {
    use std::io::Write as _;
    let mut options = fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(path)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        file.set_permissions(fs::Permissions::from_mode(0o600))?;
    }
    file.write_all(text.as_bytes())?;
    file.write_all(b"\n")?;
    file.sync_all()
}

#[cfg(test)]
#[path = "failure_report_tests.rs"]
mod tests;
