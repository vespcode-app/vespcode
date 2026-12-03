//! A JSON-RPC connection to a CLI child, one JSON object per line each way:
//! `codex app-server` ([`crate::codex`]), `agy acp` ([`crate::antigravity`])
//! and `grok agent stdio` ([`crate::grok`]).
//! Our requests get numeric ids; the child's own requests (approvals,
//! questions) arrive with its ids and are answered with [`Client::respond`];
//! lines that aren't JSON are dropped.

use std::collections::HashMap;
use std::future::Future;
use std::process::Stdio;
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::{Child, ChildStdout, Command};
use tokio::sync::{mpsc, oneshot};

use crate::HarnessError;
use crate::cli::{self, StderrTail};

/// How a CLI speaks it.
pub(crate) struct Dialect {
    /// The server as errors name it (`codex app-server`).
    pub name: &'static str,
    /// Every message carries `"jsonrpc": "2.0"` (ACP); Codex's go without.
    pub versioned: bool,
    /// Set, every line each way goes to stderr, tagged with [`Dialect::tag`].
    pub trace_env: &'static str,
    pub tag: &'static str,
}

/// Something the server sent that isn't an answer to us.
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum Incoming {
    Notification { method: String, params: Value },
    /// Waits for [`Client::respond`] under `id`.
    Request { id: Value, method: String, params: Value },
}

type Waiters = Arc<Mutex<HashMap<i64, oneshot::Sender<Result<Value, String>>>>>;

/// The writing half; cheap to clone. Requests resolve when the reader sees
/// their answer, or fail once the server is gone.
#[derive(Clone)]
pub(crate) struct Client {
    lines: mpsc::UnboundedSender<String>,
    waiters: Waiters,
    next_id: Arc<AtomicI64>,
    dialect: &'static Dialect,
}

impl Client {
    pub(crate) fn request(&self, method: &str, params: Value) -> impl Future<Output = Result<Value, String>> + Send + 'static {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = oneshot::channel();
        self.waiters.lock().unwrap().insert(id, tx);
        if !self.send(json!({ "id": id, "method": method, "params": params })) {
            self.waiters.lock().unwrap().remove(&id);
        }
        let name = self.dialect.name;
        async move { rx.await.unwrap_or_else(|_| Err(format!("{name} exited"))) }
    }

    /// Sends `method` and forgets the answer.
    pub(crate) fn fire(&self, method: &str, params: Value) {
        tokio::spawn(self.request(method, params));
    }

    /// A notification; `params` left out when null.
    pub(crate) fn notify(&self, method: &str, params: Value) {
        let message = if params.is_null() {
            json!({ "method": method })
        } else {
            json!({ "method": method, "params": params })
        };
        self.send(message);
    }

    pub(crate) fn respond(&self, id: &Value, result: Value) {
        self.send(json!({ "id": id, "result": result }));
    }

    pub(crate) fn respond_error(&self, id: &Value, message: &str) {
        self.send(json!({ "id": id, "error": { "code": -32601, "message": message } }));
    }

    /// False once the server's stdin is gone.
    fn send(&self, mut message: Value) -> bool {
        if self.dialect.versioned {
            message["jsonrpc"] = "2.0".into();
        }
        self.lines.send(message.to_string()).is_ok()
    }
}

/// A running server. Dropping every [`Client`] closes its stdin, which
/// ends it.
pub(crate) struct Server {
    pub child: Child,
    pub client: Client,
    pub incoming: mpsc::Receiver<Incoming>,
    pub stderr: StderrTail,
}

impl Server {
    /// Spawns `cmd` (`name` the CLI's, for a spawn error), speaking `dialect`
    /// on its stdio, and sends `initialize` with `params`: the server and the
    /// answer, else why it didn't answer within `timeout` (it's stopped then).
    pub(crate) async fn start(
        mut cmd: Command,
        name: &'static str,
        dialect: &'static Dialect,
        params: Value,
        timeout: Duration,
    ) -> Result<(Self, Value), HarnessError> {
        cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
        let mut child = cmd.spawn().map_err(|e| HarnessError::Spawn(name, e))?;
        let stdin = child.stdin.take().expect("piped stdin");
        let stdout = child.stdout.take().expect("piped stdout");
        let stderr = StderrTail::collect(child.stderr.take().expect("piped stderr"));
        let (lines, lines_rx) = mpsc::unbounded_channel::<String>();
        let trace = std::env::var_os(dialect.trace_env).is_some();
        let lines_rx = if trace { traced(lines_rx, dialect.tag) } else { lines_rx };
        tokio::spawn(cli::write_stdin(stdin, lines_rx));

        let waiters: Waiters = Arc::default();
        let (incoming_tx, incoming) = mpsc::channel(512);
        let tag = trace.then_some(dialect.tag);
        tokio::spawn(read_stdout(stdout, Arc::clone(&waiters), incoming_tx, tag));

        let client = Client {
            lines,
            waiters,
            next_id: Arc::new(AtomicI64::new(0)),
            dialect,
        };
        let failed = |message: String| HarnessError::Probe(stderr.under(message));
        let answer = match tokio::time::timeout(timeout, client.request("initialize", params)).await {
            Ok(Ok(info)) => Ok(info),
            Ok(Err(e)) => Err(failed(format!("{} didn't start: {e}", dialect.name))),
            Err(_) => Err(failed(format!("{} didn't answer", dialect.name))),
        };
        match answer {
            Ok(info) => Ok((
                Self {
                    child,
                    client,
                    incoming,
                    stderr,
                },
                info,
            )),
            Err(error) => {
                drop(client);
                cli::kill_tree(&mut child).await;
                Err(error)
            }
        }
    }

    /// Lets the server go: its stdin closes, and [`retire`] runs in the
    /// background.
    pub(crate) fn shut_down(self) {
        let Self { client, mut child, .. } = self;
        drop(client);
        tokio::spawn(async move { retire(&mut child).await });
    }
}

/// Waits [`cli::EXIT_GRACE`] for a server whose stdin closed to exit, then
/// stops its tree (⚠ an npm shim's `cmd` → `node` → the CLI).
pub(crate) async fn retire(child: &mut Child) -> Option<std::process::ExitStatus> {
    if let Ok(status) = tokio::time::timeout(cli::EXIT_GRACE, child.wait()).await {
        return status.ok();
    }
    cli::kill_tree(child).await;
    None
}

/// The UI's request id for a server request, `prefix`ed by the CLI.
pub(crate) fn request_key(prefix: &str, id: &Value) -> String {
    match id {
        Value::String(s) => format!("{prefix}-{s}"),
        other => format!("{prefix}-{other}"),
    }
}

/// Passes `lines` on, printing each.
fn traced(mut lines: mpsc::UnboundedReceiver<String>, tag: &'static str) -> mpsc::UnboundedReceiver<String> {
    let (tx, rx) = mpsc::unbounded_channel();
    tokio::spawn(async move {
        while let Some(line) = lines.recv().await {
            eprintln!("[{tag}] -> {line}");
            if tx.send(line).is_err() {
                return;
            }
        }
    });
    rx
}

/// `tag`: print each line read, so tagged.
async fn read_stdout(stdout: ChildStdout, waiters: Waiters, incoming: mpsc::Sender<Incoming>, tag: Option<&str>) {
    let mut lines = BufReader::new(stdout).lines();
    while let Ok(Some(line)) = lines.next_line().await {
        if let Some(tag) = tag {
            eprintln!("[{tag}] <- {line}");
        }
        match parse_line(&line) {
            Some(Parsed::Incoming(event)) => {
                // A dropped receiver (a one-shot server) only stops the
                // forwarding; answers still need reading.
                let _ = incoming.send(event).await;
            }
            Some(Parsed::Answer(id, result)) => {
                if let Some(waiter) = waiters.lock().unwrap().remove(&id) {
                    let _ = waiter.send(result);
                }
            }
            None => {}
        }
    }
    // Fail whatever is still waiting.
    waiters.lock().unwrap().clear();
}

#[derive(Debug, PartialEq)]
enum Parsed {
    Incoming(Incoming),
    Answer(i64, Result<Value, String>),
}

/// One line from the server; `None` for stray output and answers we can't
/// place.
fn parse_line(line: &str) -> Option<Parsed> {
    let mut msg: Value = serde_json::from_str(line.trim()).ok()?;
    let method = msg.get("method").and_then(Value::as_str).map(str::to_owned);
    let id = msg.get("id").cloned().filter(|id| !id.is_null());
    let params = msg.get_mut("params").map(Value::take).unwrap_or(Value::Null);
    match (method, id) {
        (Some(method), Some(id)) => Some(Parsed::Incoming(Incoming::Request { id, method, params })),
        (Some(method), None) => Some(Parsed::Incoming(Incoming::Notification { method, params })),
        (None, Some(id)) => {
            let id = id.as_i64()?;
            let result = match msg.get_mut("error") {
                Some(error) => Err(error
                    .get("message")
                    .and_then(Value::as_str)
                    .map_or_else(|| error.to_string(), str::to_owned)),
                None => Ok(msg.get_mut("result").map(Value::take).unwrap_or(Value::Null)),
            };
            Some(Parsed::Answer(id, result))
        }
        (None, None) => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lines_sort_into_answers_requests_and_notifications() {
        assert_eq!(
            parse_line(r#"{"id":3,"result":{"ok":true}}"#),
            Some(Parsed::Answer(3, Ok(json!({"ok": true}))))
        );
        assert_eq!(
            parse_line(r#"{"jsonrpc":"2.0","id":2,"error":{"code":-32002,"message":"no session"}}"#),
            Some(Parsed::Answer(2, Err("no session".into())))
        );
        assert_eq!(
            parse_line(r#"{"id":"s1","method":"item/tool/requestUserInput","params":{"q":1}}"#),
            Some(Parsed::Incoming(Incoming::Request {
                id: json!("s1"),
                method: "item/tool/requestUserInput".into(),
                params: json!({"q": 1}),
            }))
        );
        assert_eq!(
            parse_line(r#"{"jsonrpc":"2.0","method":"session/update","params":{}}"#),
            Some(Parsed::Incoming(Incoming::Notification {
                method: "session/update".into(),
                params: json!({}),
            }))
        );
        assert_eq!(parse_line("Open the following link to authenticate the ACP server: https://x"), None);
        assert_eq!(parse_line("42"), None);
    }

    #[test]
    fn request_keys_are_prefixed() {
        assert_eq!(request_key("codex", &json!(3)), "codex-3");
        assert_eq!(request_key("agy", &json!("1")), "agy-1");
    }
}
