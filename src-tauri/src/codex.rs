//! Codex as a provider (Settings › Providers): its status, signing in and
//! out, installing and updating it, the newest release, and the plan's usage.

use vespcode_harness::codex::provider::{self, SignInControl};
use vespcode_proto::{ProviderStatus, SignInStarted, UsageWindow};
use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;

use crate::err;

const NPM_URL: &str = "https://registry.npmjs.org/@openai/codex";

/// Whether Codex is installed, its version, and who is signed in.
#[tauri::command]
pub async fn codex_status() -> ProviderStatus {
    provider::status(None).await
}

pub type SignIns = crate::sign_in::SignIns<SignInControl>;

/// Starts ChatGPT's sign-in and opens its page in the browser; the URL is
/// the fallback, for when that didn't work. [`codex_sign_in_wait`] waits
/// for the end.
#[tauri::command]
pub async fn codex_sign_in_start(app: AppHandle, sign_ins: State<'_, SignIns>) -> Result<SignInStarted, String> {
    if let Some(old) = sign_ins.take() {
        old.cancel();
    }
    let sign_in = provider::start_sign_in(None).await.map_err(err)?;
    let url = sign_in.url().to_owned();
    if let Err(error) = app.opener().open_url(&url, None::<&str>) {
        log::warn!("opening the Codex sign-in page: {error}");
    }
    sign_ins.begin(sign_in.control(), sign_in.finish());
    Ok(SignInStarted { url })
}

/// Waits for the sign-in in progress to finish.
#[tauri::command]
pub async fn codex_sign_in_wait(sign_ins: State<'_, SignIns>) -> Result<(), String> {
    sign_ins.wait().await
}

#[tauri::command]
pub fn codex_sign_in_cancel(sign_ins: State<'_, SignIns>) {
    if let Some(control) = sign_ins.take() {
        control.cancel();
    }
}

/// `codex logout`.
#[tauri::command]
pub async fn codex_sign_out() -> Result<(), String> {
    provider::sign_out(None).await.map_err(err)
}

/// `codex update`.
#[tauri::command]
pub async fn codex_update() -> Result<(), String> {
    provider::update(None).await.map_err(err)
}

/// Runs OpenAI's installer.
#[tauri::command]
pub async fn codex_install() -> Result<(), String> {
    provider::install().await.map_err(err)
}

/// The newest release on npm (`latest` dist-tag).
#[tauri::command]
pub async fn codex_latest_version() -> Result<String, String> {
    crate::http::npm_latest(NPM_URL).await
}

/// The ChatGPT plan's rate-limit windows; none for an API key or while
/// signed out.
#[tauri::command]
pub async fn codex_usage() -> Result<Option<Vec<UsageWindow>>, String> {
    provider::usage(None).await.map_err(err)
}
