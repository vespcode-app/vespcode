//! Grok's CLI as a provider: its version (`grok --version`), its account and
//! the plan's usage (grok's ACP extensions `_x.ai/auth/check_subscription`
//! and `_x.ai/billing`, which start no session and spend nothing), updating
//! it (`grok update`, `grok update --check --json` for the newest release),
//! installing it (xAI's script), signing in (`grok login --oauth`: the
//! browser, back to a local listener) and out (`grok logout`).

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Arc;
use std::time::Duration;

use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt, AsyncRead, BufReader};
use tokio::process::{Child, Command};
use tokio::sync::Notify;
use vespcode_proto::{ProviderAccount, ProviderStatus, UsageWindow};

use super::{acp, find};
use crate::HarnessError;
use crate::cli::{self, failed};

pub const INSTALL_URL: &str = "https://x.ai/cli";
/// Where the sign-in goes when the CLI names no page of its own.
const SIGN_IN_PAGE: &str = "https://accounts.x.ai/sign-in";

const PROBE_TIMEOUT: Duration = Duration::from_secs(30);
const UPDATE_TIMEOUT: Duration = Duration::from_secs(10 * 60);
/// How long a sign-in waits on the browser.
const SIGN_IN_TIMEOUT: Duration = Duration::from_secs(10 * 60);
/// How long the CLI gets to print its sign-in page.
const LINK_TIMEOUT: Duration = Duration::from_secs(15);
/// Who took too long, in a timeout's error.
const WHO: &str = "Grok";

/// A command of the CLI's own in the home folder, its output captured.
fn command(exe: &Path) -> Command {
    let mut cmd = cli::captured(super::command(exe));
    if let Some(home) = cli::home_dir() {
        cmd.current_dir(home);
    }
    cmd
}

/// `grok --version` (`grok 1.0.100 (a43f92cc35ed) [stable]`).
async fn version(exe: &Path) -> Result<String, HarnessError> {
    let mut cmd = command(exe);
    cmd.arg("--version");
    let out = cli::output_ok(cmd, PROBE_TIMEOUT, WHO).await?;
    cli::parse_version(&out.stdout).ok_or_else(|| failed("grok didn't say its version."))
}

/// Asks `method` of a `grok agent` started in the home folder just for it.
async fn ask(exe: &Path, method: &str) -> Result<Result<Value, String>, HarnessError> {
    let (server, _) = tokio::time::timeout(PROBE_TIMEOUT, acp::start(exe, cli::home_dir().as_deref()))
        .await
        .map_err(|_| failed("grok agent didn't start"))??;
    let answer = tokio::time::timeout(PROBE_TIMEOUT, server.client.request(method, json!({})))
        .await
        .unwrap_or_else(|_| Err(format!("grok didn't answer {method}")));
    server.shut_down();
    Ok(answer)
}

/// The account, as `_x.ai/auth/check_subscription` describes it.
fn account(answer: &Value) -> ProviderAccount {
    let logged_in = answer["authenticated"].as_bool() == Some(true);
    let meta = &answer["meta"];
    let text = |v: &Value| v.as_str().map(str::trim).filter(|s| !s.is_empty()).map(str::to_owned);
    ProviderAccount {
        logged_in,
        method: logged_in.then(|| "Grok".into()),
        email: logged_in.then(|| text(&meta["email"])).flatten(),
        organization: logged_in.then(|| text(&meta["team_name"])).flatten(),
        plan: logged_in.then(|| text(&meta["subscription_tier"])).flatten(),
    }
}

/// The installed CLI, its version and its account.
pub async fn status(binary: Option<&Path>) -> ProviderStatus {
    let Ok(exe) = find(binary) else {
        return ProviderStatus::default();
    };
    let mut status = ProviderStatus {
        installed: true,
        path: Some(exe.display().to_string()),
        ..ProviderStatus::default()
    };
    match version(&exe).await {
        Ok(version) => status.version = Some(version),
        Err(e) => {
            status.error = Some(format!("Version check failed: {e}"));
            return status;
        }
    }
    match ask(&exe, "_x.ai/auth/check_subscription").await {
        Ok(Ok(answer)) => status.account = Some(account(&answer)),
        Ok(Err(e)) => status.error = Some(format!("Login check failed: {e}")),
        Err(e) => status.error = Some(format!("Login check failed: {e}")),
    }
    status
}

/// The plan's usage this period; `None` signed out or without a
/// subscription's credits.
pub async fn usage(binary: Option<&Path>) -> Result<Option<Vec<UsageWindow>>, HarnessError> {
    let exe = find(binary)?;
    match ask(&exe, "_x.ai/billing").await? {
        Ok(answer) => Ok(usage_window(&answer["config"]).map(|w| vec![w])),
        Err(e) if e.to_ascii_lowercase().contains("auth") => Ok(None),
        Err(e) => Err(failed(e)),
    }
}

/// `_x.ai/billing`'s `config`: how much of the period's credit is used.
fn usage_window(config: &Value) -> Option<UsageWindow> {
    let percent = config["creditUsagePercent"].as_f64()?;
    let period = &config["currentPeriod"];
    let label = match period["type"].as_str().unwrap_or_default() {
        "USAGE_PERIOD_TYPE_WEEKLY" => "Week",
        "USAGE_PERIOD_TYPE_DAILY" => "Day",
        "USAGE_PERIOD_TYPE_MONTHLY" => "Month",
        _ => "Credits",
    };
    Some(UsageWindow {
        label: label.into(),
        used: (percent / 100.0).clamp(0.0, 1.0),
        resets_at: period["end"]
            .as_str()
            .or_else(|| config["billingPeriodEnd"].as_str())
            .map(str::to_owned),
    })
}

/// The newest release, as `grok update --check --json` says.
pub async fn latest_version(binary: Option<&Path>) -> Result<String, HarnessError> {
    let mut cmd = command(&find(binary)?);
    cmd.args(["update", "--check", "--json"]);
    let out = cli::output_ok(cmd, PROBE_TIMEOUT, WHO).await?;
    let answer: Value = out
        .stdout
        .lines()
        .rev()
        .find_map(|line| serde_json::from_str(line.trim()).ok())
        .ok_or_else(|| failed("grok didn't say which release is newest."))?;
    if let Some(error) = answer["error"].as_str().filter(|e| !e.is_empty()) {
        return Err(failed(error));
    }
    answer["latestVersion"]
        .as_str()
        .map(str::to_owned)
        .ok_or_else(|| failed("grok didn't say which release is newest."))
}

/// `grok update`.
pub async fn update(binary: Option<&Path>) -> Result<(), HarnessError> {
    let mut cmd = command(&find(binary)?);
    cmd.arg("update");
    cli::output_ok(cmd, UPDATE_TIMEOUT, WHO).await.map(drop)
}

/// Runs xAI's installer for this platform.
pub async fn install() -> Result<(), HarnessError> {
    let installer = cli::installer(
        "irm https://x.ai/cli/install.ps1 | iex",
        "bash",
        "curl -fsSL https://x.ai/cli/install.sh | bash",
    );
    cli::output_ok(installer, UPDATE_TIMEOUT, "Grok's installer").await?;
    find(None).map(drop)
}

/// `grok logout`.
pub async fn sign_out(binary: Option<&Path>) -> Result<(), HarnessError> {
    let mut cmd = command(&find(binary)?);
    cmd.arg("logout");
    cli::output_ok(cmd, PROBE_TIMEOUT, WHO).await.map(drop)
}

/// A browser sign-in through `grok login --oauth`, waiting for the browser
/// to come back to the CLI's own listener. Dropping it stops the CLI, which
/// ends the sign-in.
pub struct SignIn {
    child: Child,
    url: String,
    control: SignInControl,
    /// The end of what it printed, for an error.
    printed: Arc<std::sync::Mutex<String>>,
}

/// Cancels a [`SignIn`] from elsewhere; cheap to clone.
#[derive(Clone)]
pub struct SignInControl {
    cancel: Arc<Notify>,
}

impl SignInControl {
    pub fn cancel(&self) {
        self.cancel.notify_one();
    }
}

impl SignIn {
    /// The page to sign in on, should the browser not have opened.
    pub fn url(&self) -> &str {
        &self.url
    }

    pub fn control(&self) -> SignInControl {
        self.control.clone()
    }

    /// Waits for the CLI to finish the sign-in and exit, a cancel, or
    /// [`SIGN_IN_TIMEOUT`].
    pub async fn finish(mut self) -> Result<(), HarnessError> {
        let outcome = tokio::select! {
            status = self.child.wait() => match status {
                Ok(status) if status.success() => Ok(()),
                Ok(_) => {
                    let printed = cli::strip_ansi(&self.printed.lock().unwrap());
                    let last = printed.lines().map(str::trim).rfind(|l| !l.is_empty()).unwrap_or_default().to_owned();
                    Err(failed(if last.is_empty() {
                        "Grok couldn't finish the sign-in. Start it again.".to_owned()
                    } else {
                        format!("Grok couldn't finish the sign-in: {last}")
                    }))
                }
                Err(e) => Err(failed(e.to_string())),
            },
            () = self.control.cancel.notified() => Err(failed("Sign-in cancelled.")),
            () = tokio::time::sleep(SIGN_IN_TIMEOUT) => Err(failed("The sign-in timed out.")),
        };
        if outcome.is_err() {
            cli::kill_tree(&mut self.child).await;
        }
        outcome
    }
}

/// The first web link in `text`.
fn link(text: &str) -> Option<String> {
    let start = text.find("https://")?;
    let link: String = text[start..]
        .chars()
        .take_while(|c| !c.is_whitespace() && !matches!(c, '"' | '\'' | '<' | '>' | ')' | '\u{1b}'))
        .collect();
    (link.len() > "https://".len()).then_some(link)
}

/// Keeps what `stream` prints in `printed`, sending the first link on.
fn watch(
    stream: impl AsyncRead + Unpin + Send + 'static,
    printed: Arc<std::sync::Mutex<String>>,
    link_tx: Arc<std::sync::Mutex<Option<tokio::sync::oneshot::Sender<String>>>>,
) {
    tokio::spawn(async move {
        let mut lines = BufReader::new(stream).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            if let Some(found) = link(&cli::strip_ansi(&line))
                && let Some(tx) = link_tx.lock().unwrap().take()
            {
                let _ = tx.send(found);
            }
            let mut kept = printed.lock().unwrap();
            kept.push_str(&line);
            kept.push('\n');
            if kept.len() > 8 * 1024 {
                let cut = kept.len() - 8 * 1024;
                let cut = (cut..kept.len()).find(|i| kept.is_char_boundary(*i)).unwrap_or(0);
                kept.drain(..cut);
            }
        }
    });
}

/// Starts the browser sign-in with `grok login --oauth`, which opens the
/// browser itself: [`SignIn::url`] is the page it printed (else xAI's
/// sign-in page), for when the browser didn't open. Then [`SignIn::finish`].
pub async fn start_sign_in(binary: Option<&Path>) -> Result<SignIn, HarnessError> {
    let exe: PathBuf = find(binary)?;
    let mut cmd = super::command(&exe);
    cmd.args(["login", "--oauth"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    if let Some(home) = cli::home_dir() {
        cmd.current_dir(home);
    }
    let mut child = cmd.spawn().map_err(|e| HarnessError::Spawn(super::NAME, e))?;
    let printed = Arc::new(std::sync::Mutex::new(String::new()));
    let (link_tx, link_rx) = tokio::sync::oneshot::channel();
    let link_tx = Arc::new(std::sync::Mutex::new(Some(link_tx)));
    watch(child.stdout.take().expect("piped stdout"), Arc::clone(&printed), Arc::clone(&link_tx));
    watch(child.stderr.take().expect("piped stderr"), Arc::clone(&printed), link_tx);

    let url = match tokio::time::timeout(LINK_TIMEOUT, link_rx).await {
        Ok(Ok(url)) => url,
        // It may open the browser without saying where.
        _ => {
            if let Ok(Some(status)) = child.try_wait() {
                let said = cli::last_lines(&cli::strip_ansi(&printed.lock().unwrap()));
                return Err(failed(if status.success() {
                    "Grok is already signed in.".to_owned()
                } else if said.is_empty() {
                    "Grok couldn't start the sign-in.".to_owned()
                } else {
                    format!("Grok couldn't start the sign-in: {said}")
                }));
            }
            SIGN_IN_PAGE.to_owned()
        }
    };
    Ok(SignIn {
        child,
        url,
        control: SignInControl {
            cancel: Arc::new(Notify::new()),
        },
        printed,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// As grok 1.0.100 answers `_x.ai/auth/check_subscription`.
    #[test]
    fn the_account_comes_from_the_subscription_check() {
        let answer = json!({ "authenticated": true, "meta": { "email": "a@b.c", "auth_mode": "Oidc",
            "team_name": null, "subscription_tier": "SuperGrok" } });
        let account = account(&answer);
        assert!(account.logged_in);
        assert_eq!(account.email.as_deref(), Some("a@b.c"));
        assert_eq!(account.plan.as_deref(), Some("SuperGrok"));
        assert_eq!(account.organization, None);
        assert!(!super::account(&json!({ "authenticated": false })).logged_in);
    }

    /// As grok 1.0.100 answers `_x.ai/billing`.
    #[test]
    fn credits_become_a_window() {
        let config = json!({ "creditUsagePercent": 1,
            "currentPeriod": { "type": "USAGE_PERIOD_TYPE_WEEKLY", "start": "2026-12-03T21:00:29.247+00:00",
                               "end": "2026-12-10T21:00:29.247+00:00" },
            "prepaidBalance": { "val": 0 }, "isUnifiedBillingUser": true });
        let window = usage_window(&config).unwrap();
        assert_eq!(window.label, "Week");
        assert!((window.used - 0.01).abs() < 1e-9);
        assert_eq!(window.resets_at.as_deref(), Some("2026-12-10T21:00:29.247+00:00"));
        assert_eq!(usage_window(&json!({})), None);
    }

    #[test]
    fn finds_the_sign_in_link() {
        assert_eq!(
            link("Open \u{1b}[4mhttps://accounts.x.ai/oauth?x=1\u{1b}[0m to sign in").as_deref(),
            Some("https://accounts.x.ai/oauth?x=1")
        );
        assert_eq!(link("Waiting for the browser…"), None);
    }

    /// Reads this machine's grok (no session, nothing spent):
    /// `cargo test -p vespcode-harness grok::provider::tests::live -- --ignored --nocapture`.
    #[tokio::test]
    #[ignore = "needs grok installed"]
    async fn live_status_usage_and_latest() {
        let status = status(None).await;
        println!("{status:?}");
        assert!(status.installed && status.version.is_some(), "{status:?}");
        assert!(status.error.is_none(), "{status:?}");
        let signed_in = status.account.as_ref().is_some_and(|a| a.logged_in);
        let usage = usage(None).await.unwrap();
        println!("{usage:?}");
        assert_eq!(usage.is_some(), signed_in);
        let latest = latest_version(None).await.unwrap();
        println!("latest {latest}");
        assert!(cli::parse_version(&latest).is_some());
    }
}
