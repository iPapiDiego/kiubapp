//! Página pública (para quien tiene acceso) de la versión en github.com.
//!
//! La interfaz no envía ninguna URL: Rust la construye y la valida antes de
//! entregarla al navegador del sistema.

use super::REPO;
use crate::utils::error::{AppError, AppResult};
use tauri::Url;

/// URL de la versión indicada o, sin una versión válida, de la última publicada.
pub fn release_page_url(version: Option<&str>) -> AppResult<Url> {
    let path = match version.filter(|value| is_plain_version(value)) {
        Some(version) => format!("tag/v{version}"),
        None => "latest".to_string(),
    };
    let url = Url::parse(&format!("https://github.com/{REPO}/releases/{path}"))
        .map_err(|_| AppError::UpdaterInvalidData)?;
    if is_release_page_url(&url) {
        Ok(url)
    } else {
        Err(AppError::UpdaterInvalidData)
    }
}

/// Solo HTTPS a github.com, sin credenciales, puerto, consulta ni fragmento, y
/// únicamente la página de versiones del repositorio propio.
fn is_release_page_url(url: &Url) -> bool {
    let prefix = format!("/{REPO}/releases/");
    let page = url.path().strip_prefix(&prefix);
    url.scheme() == "https"
        && url.host_str() == Some("github.com")
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none()
        && url.query().is_none()
        && url.fragment().is_none()
        && page.is_some_and(|page| {
            page == "latest" || page.strip_prefix("tag/v").is_some_and(is_plain_version)
        })
}

/// `X.Y.Z` solo con cifras, como las etiquetas que publica `release.yml`.
fn is_plain_version(version: &str) -> bool {
    let parts: Vec<&str> = version.split('.').collect();
    parts.len() == 3
        && parts
            .iter()
            .all(|part| !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit()))
}

#[cfg(test)]
mod tests {
    use super::*;

    const BASE: &str = "https://github.com/iPapiDiego/whatsapp-app/releases";

    #[test]
    fn builds_the_tag_or_latest_page() {
        let page = |version| release_page_url(version).map(String::from).ok();
        assert_eq!(page(Some("1.2.3")), Some(format!("{BASE}/tag/v1.2.3")));
        assert_eq!(page(None), Some(format!("{BASE}/latest")));
        for bad in ["", "1.2", "1.2.3/../../x", "1.2.3?a=b", "v1.2.3", "1.2.x"] {
            assert_eq!(page(Some(bad)), Some(format!("{BASE}/latest")), "{bad}");
        }
    }

    #[test]
    fn rejects_anything_but_the_own_release_pages() {
        for bad in [
            "http://github.com/iPapiDiego/whatsapp-app/releases/latest",
            "https://github.com.evil.test/iPapiDiego/whatsapp-app/releases/latest",
            "https://user@github.com/iPapiDiego/whatsapp-app/releases/latest",
            "https://github.com:8443/iPapiDiego/whatsapp-app/releases/latest",
            "https://github.com/otro/whatsapp-app/releases/latest",
            "https://github.com/iPapiDiego/whatsapp-app/releases/latest?x=1",
            "https://github.com/iPapiDiego/whatsapp-app/releases/latest#x",
            "https://github.com/iPapiDiego/whatsapp-app/releases/download/v1.0.0/a.deb",
            "https://github.com/iPapiDiego/whatsapp-app/releases/../../otro",
            "file:///etc/passwd",
        ] {
            assert!(!is_release_page_url(&Url::parse(bad).unwrap()), "{bad}");
        }
    }
}
