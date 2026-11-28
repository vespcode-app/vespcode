//! The Agent Client Protocol connection to an `agy acp` child: JSON-RPC 2.0
//! ([`crate::jsonrpc`]).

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
    name: "agy acp",
    versioned: true,
    trace_env: "VESPCODE_AGY_TRACE",
    tag: "agy",
};

/// Starts `agy acp` in `cwd` and completes the `initialize` handshake: the
/// agent, and its answer (its capabilities and version).
pub(super) async fn start(exe: &Path, cwd: Option<&Path>) -> Result<(Server, Value), HarnessError> {
    let mut cmd = super::command(exe);
    cmd.arg("acp");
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
