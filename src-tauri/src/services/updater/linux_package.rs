//! Identificación de paquetes e instalación mediante el ayudante fijo de polkit.
use crate::utils::error::{AppError, AppResult};
use serde::Serialize;
use std::{ffi::OsString, path::Path, process::Command, sync::Arc};

pub(super) const HELPER_PATH: &str = "/usr/lib/kiubapp/kiubapp-update-helper";
pub(super) type HelperRunner =
    Arc<dyn Fn(&[OsString]) -> std::io::Result<Option<i32>> + Send + Sync>;

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum PackageFamily {
    Deb,
    Rpm,
    Arch,
}
impl PackageFamily {
    pub(super) fn target(self) -> &'static str {
        match self {
            Self::Deb => "linux-x86_64-deb",
            Self::Rpm => "linux-x86_64-rpm",
            Self::Arch => "linux-x86_64-pacman",
        }
    }
    fn name(self) -> &'static str {
        match self {
            Self::Deb => "deb",
            Self::Rpm => "rpm",
            Self::Arch => "arch",
        }
    }
}

#[cfg(any(target_os = "linux", test))]
pub(super) fn detect_family(
    exe: &Path,
    query: &dyn Fn(&str, &[&str]) -> Option<String>,
) -> Option<PackageFamily> {
    let path = exe.to_str()?;
    if query("dpkg-query", &["-S", path]).is_some_and(|s| {
        s.lines()
            .any(|line| line.split(':').next() == Some("kiub-app"))
    }) {
        return Some(PackageFamily::Deb);
    }
    if query("rpm", &["-qf", "--qf", "%{NAME}", path]).is_some_and(|s| s.trim() == "kiub-app") {
        return Some(PackageFamily::Rpm);
    }
    if query("pacman", &["-Qqo", path]).is_some_and(|s| s.trim() == "kiubapp") {
        return Some(PackageFamily::Arch);
    }
    None
}

pub(super) fn detect_installed() -> Option<PackageFamily> {
    #[cfg(target_os = "linux")]
    {
        let exe = std::env::current_exe().ok()?;
        detect_family(&exe, &|program, args| {
            let output = Command::new(program).args(args).output().ok()?;
            output
                .status
                .success()
                .then(|| String::from_utf8_lossy(&output.stdout).into_owned())
        })
    }
    #[cfg(not(target_os = "linux"))]
    {
        None
    }
}

pub(super) fn helper_args(family: PackageFamily, package: &Path, hash: &str) -> Vec<OsString> {
    vec![
        HELPER_PATH.into(),
        family.name().into(),
        package.into(),
        hash.into(),
    ]
}
pub(super) fn helper_result(code: Option<i32>) -> AppResult<()> {
    match code {
        Some(0) => Ok(()),
        Some(126) => Err(AppError::UpdaterAuthDismissed),
        Some(127) => Err(AppError::UpdaterAuthUnavailable),
        Some(10) => Err(AppError::UpdaterPackageBusy),
        Some(11) => Err(AppError::UpdaterDependencyMissing),
        Some(4) => Err(AppError::UpdaterPackageMismatch),
        Some(3) => Err(AppError::UpdaterInvalidSignature),
        _ => Err(AppError::UpdaterInstallFailed),
    }
}
pub(super) fn runner() -> HelperRunner {
    Arc::new(|args| {
        Command::new("pkexec")
            .args(args)
            .status()
            .map(|status| status.code())
    })
}

/// La carpeta privada se elimina incluso si falla la instalación.
struct Staging(std::path::PathBuf);
impl Drop for Staging {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

pub(super) fn install(family: PackageFamily, bytes: &[u8], runner: &HelperRunner) -> AppResult<()> {
    use std::io::Write;
    use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
    let path = std::env::temp_dir().join(format!("kiubapp-update-{}", uuid::Uuid::new_v4()));
    std::fs::DirBuilder::new()
        .mode(0o700)
        .create(&path)
        .map_err(|_| AppError::UpdaterInstallFailed)?;
    let stage = Staging(path);
    let package = stage.0.join("package");
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(&package)
        .map_err(|_| AppError::UpdaterInstallFailed)?;
    file.write_all(bytes)
        .map_err(|_| AppError::UpdaterInstallFailed)?;
    drop(file);
    let result = Command::new("sha256sum")
        .arg(&package)
        .output()
        .map_err(|_| AppError::UpdaterInstallFailed)?;
    if !result.status.success() {
        return Err(AppError::UpdaterInstallFailed);
    }
    let hash = String::from_utf8(result.stdout).map_err(|_| AppError::UpdaterInstallFailed)?;
    let hash = hash
        .split_whitespace()
        .next()
        .ok_or(AppError::UpdaterInstallFailed)?;
    if hash.len() != 64
        || !hash
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    {
        return Err(AppError::UpdaterInstallFailed);
    }
    let result = runner(&helper_args(family, &package, hash)).map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound {
            AppError::UpdaterAuthUnavailable
        } else {
            AppError::UpdaterInstallFailed
        }
    })?;
    helper_result(result)
}
