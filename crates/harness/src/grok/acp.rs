//! The Agent Client Protocol connection to a `grok agent stdio` child:
//! JSON-RPC 2.0 ([`crate::jsonrpc`]). grok's own methods and notifications
//! go by `_x.ai/…`.

use std::path::Path;
use std::time::Duration;

use serde_json::{Value, json};

use super::NAME;
use crate::HarnessError;
use crate::jsonrpc::Dialect;
pub(super) use crate::jsonrpc::{Client, Incoming, Server, retire};

/// How long the agent gets to answer `initialize`.
const INITIALIZE_TIMEOUT: Duration = Duration::from_secs(30);

const DIALECT: Dialect = Dialect {
    name: "grok agent",
    versioned: true,
    trace_env: "VESPCODE_GROK_TRACE",
    tag: "grok",
};

/// Starts `grok agent stdio` in `cwd` and completes the `initialize`
/// handshake: the agent, and its answer (its capabilities, auth methods and
/// models).
pub(super) async fn start(exe: &Path, cwd: Option<&Path>) -> Result<(Server, Value), HarnessError> {
    let mut cmd = super::command(exe);
    // Its own process, not a client of a shared leader.
    cmd.args(["agent", "--no-leader", "stdio"]);
    if let Some(cwd) = cwd {
        cmd.current_dir(cwd);
    }
    let params = json!({
        "protocolVersion": 1,
        // The agent reads and writes files itself, and runs its own
        // terminal.
        "clientCapabilities": {
            "fs": { "readTextFile": false, "writeTextFile": false },
            "terminal": false,
        },
        "clientInfo": { "name": "vespcode", "title": "VespCode", "version": env!("CARGO_PKG_VERSION") },
    });
    Server::start(cmd, NAME, &DIALECT, params, INITIALIZE_TIMEOUT).await
}
