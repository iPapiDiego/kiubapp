//! Cliente HTTP de solo lectura para la API de GitHub y latest.json.
use super::{
    SecretToken, UpdateInfo, ALLOWED_HOSTS, API_BASE, LEGACY_REPO, MAX_DOCUMENT_BYTES,
    MAX_NOTES_CHARS, REPO,
};
use crate::utils::error::{AppError, AppResult};
use reqwest::redirect::Policy;
use serde::Deserialize;
use std::{collections::HashMap, sync::Once, time::Duration};

/// Configuración de red fija en producción; las pruebas usan un servidor local.
#[derive(Clone, Debug)]
pub(crate) struct NetworkConfig {
    pub(crate) api_base: String,
    pub(crate) repo: String,
    pub(crate) allow_http: bool,
    pub(crate) allowed_hosts: Vec<String>,
}
impl NetworkConfig {
    pub(super) fn github() -> Self {
        Self {
            api_base: API_BASE.to_string(),
            repo: REPO.to_string(),
            allow_http: false,
            allowed_hosts: ALLOWED_HOSTS.iter().map(|host| host.to_string()).collect(),
        }
    }
}

pub(super) fn check_url(url: &reqwest::Url, net: &NetworkConfig) -> AppResult<()> {
    let scheme_ok = if net.allow_http {
        matches!(url.scheme(), "http" | "https")
    } else {
        url.scheme() == "https"
    };
    if !scheme_ok || !url.username().is_empty() || url.password().is_some() {
        return Err(AppError::UpdaterInvalidData);
    }
    if !net.allow_http && url.port().is_some_and(|port| port != 443) {
        return Err(AppError::UpdaterInvalidData);
    }
    let host = url.host_str().ok_or(AppError::UpdaterInvalidData)?;
    if !net.allowed_hosts.iter().any(|allowed| allowed == host) {
        return Err(AppError::UpdaterInvalidData);
    }
    Ok(())
}

pub(super) fn validate_manifest_url(raw: &str, net: &NetworkConfig) -> AppResult<()> {
    let id = [net.repo.as_str(), LEGACY_REPO]
        .iter()
        .find_map(|repo| {
            let base = net.api_base.trim_end_matches('/');
            raw.strip_prefix(&format!("{base}/repos/{repo}/releases/assets/"))
        })
        .ok_or(AppError::UpdaterInvalidData)?;
    if id.is_empty() || !id.bytes().all(|byte| byte.is_ascii_digit()) {
        return Err(AppError::UpdaterInvalidData);
    }
    let url = reqwest::Url::parse(raw).map_err(|_| AppError::UpdaterInvalidData)?;
    check_url(&url, net)
}

pub(super) fn redirect_policy(net: NetworkConfig) -> Policy {
    Policy::custom(move |attempt| {
        if attempt.previous().len() >= 5 {
            return attempt.error("demasiadas redirecciones");
        }
        if check_url(attempt.url(), &net).is_err() {
            return attempt.error("redirección no permitida");
        }
        attempt.follow()
    })
}

#[allow(deprecated)]
fn install_crypto_provider() {
    static ONCE: Once = Once::new();
    ONCE.call_once(|| {
        let _ = rustls::crypto::ring::default_provider().install_default();
    });
}

fn build_http_client(net: &NetworkConfig) -> AppResult<reqwest::Client> {
    install_crypto_provider();
    let mut builder = reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .redirect(redirect_policy(net.clone()));
    if !net.allow_http {
        builder = builder.https_only(true);
    }
    builder.build().map_err(|_| AppError::UpdaterOffline)
}

/// Espera mínima y máxima ante un límite de peticiones.
const MIN_LIMIT_WAIT: u64 = 60;
const MAX_LIMIT_WAIT: u64 = 6 * 60 * 60;

/// Segundos a esperar según `retry-after` o, con el cupo agotado, `x-ratelimit-reset`.
pub(super) fn rate_limit_wait(
    retry_after: Option<&str>,
    remaining: Option<&str>,
    reset: Option<&str>,
    now_secs: u64,
) -> u64 {
    let number = |value: Option<&str>| value.and_then(|value| value.trim().parse::<u64>().ok());
    number(retry_after)
        .or_else(|| {
            let exhausted = number(remaining) == Some(0);
            number(reset)
                .filter(|_| exhausted)
                .map(|at| at.saturating_sub(now_secs))
        })
        .unwrap_or(0)
        .clamp(MIN_LIMIT_WAIT, MAX_LIMIT_WAIT)
}

/// Sin permiso, un 403 de un GET público solo puede ser el límite de peticiones.
fn status_error(response: &reqwest::Response, authorized: bool) -> AppError {
    let header = |name: &str| {
        response
            .headers()
            .get(name)
            .and_then(|value| value.to_str().ok())
    };
    let status = response.status().as_u16();
    let limited = status == 429
        || !authorized
        || header("retry-after").is_some()
        || header("x-ratelimit-remaining") == Some("0");
    match status {
        401 => AppError::UpdaterUnauthorized,
        403 | 429 if limited => AppError::UpdaterRateLimited(rate_limit_wait(
            header("retry-after"),
            header("x-ratelimit-remaining"),
            header("x-ratelimit-reset"),
            super::now_ms() / 1000,
        )),
        403 => AppError::UpdaterForbidden,
        404 => AppError::UpdaterNotFound,
        _ => AppError::UpdaterOffline,
    }
}

pub(super) async fn github_get(
    url: &str,
    token: Option<&SecretToken>,
    accept: &str,
    net: &NetworkConfig,
) -> AppResult<Vec<u8>> {
    let parsed = reqwest::Url::parse(url).map_err(|_| AppError::UpdaterInvalidData)?;
    check_url(&parsed, net)?;
    let client = build_http_client(net)?;
    let mut request = client.get(parsed);
    if let Some(token) = token {
        request = request.header(
            reqwest::header::AUTHORIZATION,
            format!("Bearer {}", token.expose()),
        );
    }
    let response = request
        .header(reqwest::header::ACCEPT, accept)
        .header("X-GitHub-Api-Version", "2022-11-28")
        .header(reqwest::header::USER_AGENT, "kiubapp-updater")
        .send()
        .await
        .map_err(|_| AppError::UpdaterOffline)?;
    if !response.status().is_success() {
        return Err(status_error(&response, token.is_some()));
    }
    if response
        .content_length()
        .is_some_and(|len| len > MAX_DOCUMENT_BYTES as u64)
    {
        return Err(AppError::UpdaterInvalidData);
    }
    let bytes = response
        .bytes()
        .await
        .map_err(|_| AppError::UpdaterOffline)?;
    if bytes.len() > MAX_DOCUMENT_BYTES {
        return Err(AppError::UpdaterInvalidData);
    }
    Ok(bytes.to_vec())
}

pub(super) async fn validate_token_with_github(
    token: &SecretToken,
    net: &NetworkConfig,
) -> AppResult<()> {
    let url = format!("{}/repos/{}", net.api_base, net.repo);
    match github_get(&url, Some(token), "application/vnd.github+json", net).await {
        Ok(_) => Ok(()),
        Err(AppError::UpdaterNotFound) => Err(AppError::UpdaterUnauthorized),
        Err(error) => Err(error),
    }
}

#[derive(Deserialize)]
struct GithubRelease {
    tag_name: String,
    #[serde(default)]
    body: Option<String>,
    #[serde(default)]
    published_at: Option<String>,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    prerelease: bool,
    #[serde(default)]
    assets: Vec<GithubAsset>,
}
#[derive(Deserialize)]
struct GithubAsset {
    id: u64,
    name: String,
}
struct ReleaseInfo {
    notes: String,
    published_at: Option<String>,
    latest_json_url: String,
}
#[derive(Deserialize)]
struct LatestManifest {
    version: String,
    #[serde(default)]
    notes: Option<String>,
    #[serde(default)]
    pub_date: Option<String>,
    platforms: HashMap<String, PlatformEntry>,
}
#[derive(Deserialize, Clone)]
struct PlatformEntry {
    url: String,
    signature: String,
}
pub(super) struct FoundUpdate {
    pub(super) info: UpdateInfo,
    pub(super) manifest_url: String,
    pub(super) signature: String,
}
pub(super) enum CheckOutcome {
    Update(FoundUpdate),
    UpToDate,
}
pub(super) fn parse_version(raw: &str) -> Option<[u64; 3]> {
    let trimmed = raw.trim().trim_start_matches(['v', 'V']);
    let core = trimmed.split(['-', '+']).next().unwrap_or(trimmed);
    let mut parts = core.split('.');
    let mut values = [0u64; 3];
    for (index, value) in parts.by_ref().take(3).enumerate() {
        values[index] = value.parse().ok()?;
    }
    if parts.next().is_some() || core.is_empty() {
        return None;
    }
    Some(values)
}
/// Compara dos versiones semver simples; la remota solo es válida si es estrictamente mayor.
pub fn version_is_newer(candidate: &str, current: &str) -> AppResult<bool> {
    let candidate = parse_version(candidate).ok_or(AppError::UpdaterInvalidData)?;
    let current = parse_version(current).ok_or(AppError::UpdaterInvalidData)?;
    Ok(candidate > current)
}
pub(super) fn sanitize_notes(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .filter(|ch| !ch.is_control() || matches!(ch, '\n' | '\r' | '\t'))
        .collect();
    cleaned.trim().chars().take(MAX_NOTES_CHARS).collect()
}

async fn fetch_release_info(
    token: Option<&SecretToken>,
    net: &NetworkConfig,
) -> AppResult<ReleaseInfo> {
    let url = format!("{}/repos/{}/releases/latest", net.api_base, net.repo);
    let bytes = github_get(&url, token, "application/vnd.github+json", net)
        .await
        // Sin permiso, un 404 es «privado o sin versiones»: se ofrece configurarlo.
        .map_err(|error| match error {
            AppError::UpdaterNotFound if token.is_none() => AppError::UpdaterNoToken,
            other => other,
        })?;
    let release: GithubRelease =
        serde_json::from_slice(&bytes).map_err(|_| AppError::UpdaterInvalidData)?;
    if release.draft || release.prerelease {
        return Err(AppError::UpdaterNotFound);
    }
    let asset = release
        .assets
        .iter()
        .find(|asset| asset.name == "latest.json")
        .ok_or(AppError::UpdaterNotFound)?;
    let version = release
        .tag_name
        .trim()
        .trim_start_matches(['v', 'V'])
        .to_string();
    if parse_version(&version).is_none() {
        return Err(AppError::UpdaterInvalidData);
    }
    Ok(ReleaseInfo {
        notes: sanitize_notes(release.body.as_deref().unwrap_or("")),
        published_at: release.published_at,
        latest_json_url: format!(
            "{}/repos/{}/releases/assets/{}",
            net.api_base.trim_end_matches('/'),
            net.repo,
            asset.id
        ),
    })
}

pub(super) async fn check_release(
    net: &NetworkConfig,
    token: Option<&SecretToken>,
    current_version: &str,
    target: &str,
) -> AppResult<CheckOutcome> {
    check_release_optional(net, token, current_version, target, false).await
}

pub(super) async fn check_release_optional(
    net: &NetworkConfig,
    token: Option<&SecretToken>,
    current_version: &str,
    target: &str,
    allow_missing: bool,
) -> AppResult<CheckOutcome> {
    let release = fetch_release_info(token, net).await?;
    let bytes = github_get(
        &release.latest_json_url,
        token,
        "application/octet-stream",
        net,
    )
    .await?;
    let manifest: LatestManifest =
        serde_json::from_slice(&bytes).map_err(|_| AppError::UpdaterInvalidData)?;
    let entry = manifest.platforms.get(target);
    if let Some(entry) = entry {
        validate_manifest_url(&entry.url, net)?;
        if entry.signature.trim().is_empty() {
            return Err(AppError::UpdaterInvalidSignature);
        }
    } else if !allow_missing {
        return Err(AppError::UpdaterInvalidData);
    }
    if parse_version(&manifest.version).is_none() {
        return Err(AppError::UpdaterInvalidData);
    }
    let notes = manifest
        .notes
        .as_deref()
        .map(sanitize_notes)
        .filter(|notes| !notes.is_empty())
        .unwrap_or(release.notes);
    if !version_is_newer(&manifest.version, current_version)? {
        return Ok(CheckOutcome::UpToDate);
    }
    let manifest_version = manifest
        .version
        .trim()
        .trim_start_matches(['v', 'V'])
        .to_string();
    Ok(CheckOutcome::Update(FoundUpdate {
        info: UpdateInfo {
            version: manifest_version,
            notes,
            published_at: manifest.pub_date.or(release.published_at),
        },
        manifest_url: release.latest_json_url,
        signature: entry
            .map(|entry| entry.signature.trim().to_string())
            .unwrap_or_default(),
    }))
}

/// Comprueba que la segunda lectura del plugin coincide con lo validado y enseñado.
pub(super) fn verify_plugin_update(
    expected: &FoundUpdate,
    download_url: &reqwest::Url,
    version: &str,
    signature: &str,
    net: &NetworkConfig,
) -> AppResult<()> {
    validate_manifest_url(download_url.as_str(), net)?;
    let actual_version = version.trim().trim_start_matches(['v', 'V']).to_string();
    if actual_version != expected.info.version {
        return Err(AppError::UpdaterInvalidData);
    }
    if signature.trim() != expected.signature {
        return Err(AppError::UpdaterInvalidSignature);
    }
    Ok(())
}
