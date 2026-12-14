//! The JSON-RPC connection to a `codex app-server` child ([`crate::jsonrpc`]),
//! without the `"jsonrpc"` field.

use std::path::Path;
use std::time::Duration;

use serde_json::{Value, json};

use super::NAME;
use crate::HarnessError;
use crate::cli;
use crate::jsonrpc::Dialect;
pub(super) use crate::jsonrpc::{Client, Incoming, Server, retire};

/// How long the server gets to answer `initialize`.
const INITIALIZE_TIMEOUT: Duration = Duration::from_secs(20);
/// Tries at starting a server before giving up.
const START_ATTEMPTS: u64 = 3;

const DIALECT: Dialect = Dialect {
    name: "codex app-server",
    versioned: false,
    trace_env: "VESPCODE_CODEX_TRACE",
    tag: "codex",
};

/// Held while a server starts; see [`start`].
static STARTING: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// Starts `codex app-server` in `cwd` and completes the `initialize`
/// handshake (with the experimental API, for plan mode).
///
/// ⚠ Servers starting at the same moment race to open the CLI's SQLite
/// state under `$CODEX_HOME`, and the loser exits: so they start one at a
/// time, and one that exits before it's up is tried again.
pub(super) async fn start(exe: &Path, cwd: Option<&Path>) -> Result<Server, HarnessError> {
    let _turn = STARTING.lock().await;
    let mut attempt = 0;
    loop {
        attempt += 1;
        match start_once(exe, cwd).await {
            Err(HarnessError::Probe(_)) if attempt < START_ATTEMPTS => {
                tokio::time::sleep(Duration::from_millis(250 * attempt)).await;
            }
            result => return result,
        }
    }
}

async fn start_once(exe: &Path, cwd: Option<&Path>) -> Result<Server, HarnessError> {
    let mut cmd = cli::command(exe);
    cmd.arg("app-server");
    if let Some(cwd) = cwd {
        cmd.current_dir(cwd);
    }
    let params = json!({
        "clientInfo": { "name": "vespcode", "title": "VespCode", "version": env!("CARGO_PKG_VERSION") },
        "capabilities": {
            "experimentalApi": true,
            "requestAttestation": false,
            // Streams nothing reads: the whole turn's diff on every change,
            // and a patch's output (its item's completion has it all).
            "optOutNotificationMethods": ["turn/diff/updated", "item/fileChange/outputDelta"],
        },
    });
    let (server, _) = Server::start(cmd, NAME, &DIALECT, params, INITIALIZE_TIMEOUT).await?;
    server.client.notify("initialized", Value::Null);
    Ok(server)
}

/// Asks one thing of a server started just for it, then stops it.
pub(super) async fn one_shot(
    exe: &Path,
    cwd: Option<&Path>,
    method: &str,
    params: Value,
    timeout: Duration,
) -> Result<Value, String> {
    let mut server = tokio::time::timeout(timeout, start(exe, cwd))
        .await
        .map_err(|_| "codex app-server didn't start".to_owned())?
        .map_err(|e| e.to_string())?;
    // Nothing reads its notifications, which mustn't hold up the answer.
    server.incoming.close();
    let answer = tokio::time::timeout(timeout, server.client.request(method, params))
        .await
        .unwrap_or_else(|_| Err(format!("codex didn't answer {method}")));
    server.shut_down();
    answer
}
