//! Grok as a provider (Settings › Providers): its status, signing in and
//! out, installing and updating it, the newest release, and the plan's usage.

use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;
use vespcode_harness::grok::provider::{self, SignInControl};
use vespcode_proto::{ProviderStatus, SignInStarted, UsageWindow};

use crate::err;

/// Whether `grok` is installed, its version, and its account.
#[tauri::command]
pub async fn grok_status() -> ProviderStatus {
    provider::status(None).await
}

pub type SignIns = crate::sign_in::SignIns<SignInControl>;

/// Starts the browser sign-in, which `grok login` opens itself; the URL is
/// the fallback, for when that didn't work. [`grok_sign_in_wait`] waits for
/// the end.
#[tauri::command]
pub async fn grok_sign_in_start(sign_ins: State<'_, SignIns>) -> Result<SignInStarted, String> {
    if let Some(old) = sign_ins.take() {
        old.cancel();
    }
    let sign_in = provider::start_sign_in(None).await.map_err(err)?;
    let url = sign_in.url().to_owned();
    sign_ins.begin(sign_in.control(), sign_in.finish());
    Ok(SignInStarted { url })
}

/// Waits for the sign-in in progress to finish.
#[tauri::command]
pub async fn grok_sign_in_wait(sign_ins: State<'_, SignIns>) -> Result<(), String> {
    sign_ins.wait().await
}

#[tauri::command]
pub fn grok_sign_in_cancel(sign_ins: State<'_, SignIns>) {
    if let Some(control) = sign_ins.take() {
        control.cancel();
    }
}

#[tauri::command]
pub async fn grok_sign_out() -> Result<(), String> {
    provider::sign_out(None).await.map_err(err)
}

/// `grok update`.
#[tauri::command]
pub async fn grok_update() -> Result<(), String> {
    provider::update(None).await.map_err(err)
}

/// Runs xAI's installer; should it fail, opens the page to install from.
#[tauri::command]
pub async fn grok_install(app: AppHandle) -> Result<(), String> {
    provider::install().await.map_err(|e| {
        let _ = app.opener().open_url(provider::INSTALL_URL, None::<&str>);
        format!("{e}\nInstall the Grok CLI from {}, then check again.", provider::INSTALL_URL)
    })
}

/// The newest release, as the installed CLI's updater says.
#[tauri::command]
pub async fn grok_latest_version() -> Result<String, String> {
    provider::latest_version(None).await.map_err(err)
}

/// The plan's usage this period; none signed out.
#[tauri::command]
pub async fn grok_usage() -> Result<Option<Vec<UsageWindow>>, String> {
    provider::usage(None).await.map_err(err)
}
