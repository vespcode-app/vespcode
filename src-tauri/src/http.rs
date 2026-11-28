//! The app's HTTP client: GitHub lookups (`updater.rs`, `avatars.rs`) and
//! the providers' release and usage checks.

use std::sync::OnceLock;
use std::time::Duration;

use serde_json::Value;

pub fn client() -> Option<&'static reqwest::Client> {
    static CLIENT: OnceLock<Option<reqwest::Client>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            // Fails when one is already installed, which is fine.
            let _ = rustls::crypto::ring::default_provider().install_default();
            reqwest::Client::builder()
                .timeout(Duration::from_secs(15))
                // GitHub's API refuses requests without one.
                .user_agent("vespcode-desktop")
                .build()
                .ok()
        })
        .as_ref()
}

/// A GET on GitHub's REST API. A `GITHUB_TOKEN`/`GH_TOKEN` in the
/// environment lifts the 60-an-hour limit and reaches private repositories.
pub fn github_get(url: &str) -> Option<reqwest::RequestBuilder> {
    let mut request = client()?
        .get(url)
        .header(reqwest::header::ACCEPT, "application/vnd.github+json");
    if let Some(token) = ["GITHUB_TOKEN", "GH_TOKEN"]
        .iter()
        .find_map(|name| std::env::var(name).ok().filter(|t| !t.is_empty()))
    {
        request = request.bearer_auth(token);
    }
    Some(request)
}

/// The newest release (`latest` dist-tag) of the npm package at `url`.
pub async fn npm_latest(url: &str) -> Result<String, String> {
    let client = client().ok_or("No HTTP client.")?;
    let body: Value = client
        .get(url)
        .header(reqwest::header::ACCEPT, "application/vnd.npm.install-v1+json")
        .send()
        .await
        .map_err(|e| format!("Couldn't reach npm: {}", e.without_url()))?
        .json()
        .await
        .map_err(crate::err)?;
    body.pointer("/dist-tags/latest")
        .and_then(Value::as_str)
        .map(str::to_owned)
        .ok_or_else(|| "npm didn't say which release is newest.".into())
}
