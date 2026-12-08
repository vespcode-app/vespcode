//! Claude Code: spawns the installed `claude` CLI and speaks its stream-json
//! protocol over stdin/stdout.
//!
//! - The session opens with an `initialize` control request, whose answer
//!   lists the commands and skills ([`commands`]). The first prompt goes in
//!   behind it at once, unless it names a `$skill`: rewriting that needs the
//!   list, so it waits for the answer (or [`INITIALIZE_WAIT`]). Each turn is
//!   a user line on stdin (`$skill` rewritten to what Claude takes,
//!   attachments listed under the prompt and images inline) and ends with
//!   the CLI's `result` frame. The process stays up between turns until
//!   stdin closes.
//! - A warm run ([`warm`]) boots with no prompt; its first comes in by
//!   [`RunCommand::Send`]. The CLI does nothing until then: no model turn.
//! - VespCode's MCP server is set with the `mcp_set_servers` control request,
//!   not `--mcp-config`: given that flag, the CLI holds the first turn until
//!   every MCP server (the user's own too) has connected, seconds on a
//!   setup with a few; set this way, ours is up for the first turn and the
//!   user's connect behind it, as in a plain `claude -p`. A warm run gets
//!   it once it's known whose it is ([`RunCommand::SetMcp`]).
//! - Permissions ride the control channel (`--permission-prompt-tool stdio`):
//!   the CLI sends `can_use_tool` and waits for the answer. The access mode
//!   decides what's asked ([`approval`]); `AskUserQuestion` and plan mode's
//!   `ExitPlanMode` are always asked. Each becomes an
//!   [`AgentEvent::InputRequested`] keyed by the CLI's request id.
//! - Access and plan mode map onto `--permission-mode`, and change in place
//!   (`set_permission_mode`). Approving a plan leaves plan mode for the
//!   access mode.
//! - Interrupt sends the `interrupt` control request: the turn ends with an
//!   interrupted `result` and the process keeps running. One that doesn't
//!   report within [`INTERRUPT_SETTLE`] is ended by the run itself.
//!   Background agents and shells survive it (`perTaskStopAffordance`) and
//!   are stopped one by one (`stop_task`).
//! - When background work ends the CLI starts a turn on its own, once none
//!   runs (a `system:init` with no prompt in flight): that's
//!   [`AgentEvent::BackgroundTurn`]. One owed when a prompt is written runs
//!   ahead of the prompt's turn and looks like it until its `result` says
//!   what started it (`origin`): the event comes then, and the prompt's
//!   turn goes on into the same reply.
//! - A run that ends with background work live never reports it done; the
//!   list is left as it was for the engine to tell the agent what it lost.
//! - Prompt suggestions (`--prompt-suggestions`, and asked for in
//!   `initialize`): the CLI's guess at the next prompt, a frame after a
//!   completed turn's `result`, is [`AgentEvent::PromptSuggestion`].
//! - ⚠ The process is never stopped while a login refresh is in flight
//!   ([`refresh_lock`]): stdin closes, and a kill happens, only once it has
//!   settled.

mod approval;
mod commands;
#[cfg(target_os = "macos")]
mod keychain;
mod models;
mod normalize;
mod overrides;
pub mod provider;
mod refresh_lock;
mod wire;

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{LazyLock, Mutex};
use std::time::Duration;

use vespcode_proto::{
    AccessMode, AgentEvent, ApprovalDecision, Catalog, DoneStatus, HarnessId, InputResponse, RunRequest, SlashCommand,
    UserInputAnswer, UserInputQuestion,
};
use serde_json::Value;
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWriteExt, BufReader, Lines};
use tokio::process::{Child, ChildStdout};
use tokio::sync::mpsc;
use tokio::time::Instant;

use crate::attachments;
use crate::cli::{self, StderrTail, sleep_until};
use crate::{BoxFuture, Gone, Harness, HarnessError, Run, RunCommand, RunHandle};
use approval::Pending;
use models::config_args;
use normalize::Normalizer;
use wire::{ControlRequestFrame, Frame};

pub use models::catalog;
pub use overrides::{configure, parse_env, split_args};

const NAME: &str = "claude";
const INITIALIZE_ID: &str = "vespcode_initialize";
/// The `mcp_set_servers` a run starts with.
const MCP_ID: &str = "vespcode_mcp";
/// Asked once `initialize` answers: the context window, before the first
/// turn's `result` would report it.
const CONTEXT_USAGE_ID: &str = "vespcode_context_usage";
/// Asked as each turn ends: what fills the window by then.
const CONTEXT_BREAKDOWN_ID: &str = "vespcode_context_breakdown";
/// How long a first prompt naming a `$skill` waits on the `initialize` response.
const INITIALIZE_WAIT: Duration = Duration::from_secs(5);
/// How long an interrupted turn may take to report its end before the run
/// reports it interrupted anyway.
const INTERRUPT_SETTLE: Duration = Duration::from_secs(5);
/// How long a command probe may take, and how long its answer is reused for
/// the same folder.
const PROBE_TIMEOUT: Duration = Duration::from_secs(20);
const PROBE_TTL: Duration = Duration::from_secs(60);
/// Forces the CLI's prompt suggestions on, past its own gates and back-off.
const SUGGESTIONS_ENV: &str = "CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION";

/// The skills' names from the last `system:init` any run saw: the
/// `initialize` list doesn't say which commands are skills.
static KNOWN_SKILLS: LazyLock<Mutex<Option<HashSet<String>>>> = LazyLock::new(Mutex::default);
/// The last probe's command list per folder.
type Probed = (std::time::Instant, Vec<commands::Advertised>);
static PROBES: LazyLock<Mutex<HashMap<String, Probed>>> = LazyLock::new(Mutex::default);

/// Claude Code as a [`Harness`], over [`run`], [`run_text`], [`catalog`] and
/// [`commands`]. Its [`Options`] are read as each call starts.
pub struct Claude {
    options: Box<dyn Fn() -> Options + Send + Sync>,
}

/// What each Claude run starts with, beyond its request.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Options {
    /// The `claude` binary; else [`find`] finds it.
    pub binary: Option<PathBuf>,
    /// [`RunRequest::auto_compact_window`] for chats' runs.
    pub auto_compact_window: Option<u32>,
    /// [`RunRequest::prompt_suggestions`] for chats' runs.
    pub prompt_suggestions: bool,
}

impl Claude {
    pub fn new(options: impl Fn() -> Options + Send + Sync + 'static) -> Self {
        Self {
            options: Box::new(options),
        }
    }
}

impl Harness for Claude {
    fn id(&self) -> HarnessId {
        HarnessId::Claude
    }

    fn catalog(&self) -> Catalog {
        catalog((self.options)().binary.as_deref())
    }

    fn run(&self, mut request: RunRequest) -> Result<Run, HarnessError> {
        let options = (self.options)();
        request.auto_compact_window = options.auto_compact_window;
        request.prompt_suggestions = options.prompt_suggestions;
        run(request, options.binary.as_deref())
    }

    fn warm(&self, mut request: RunRequest) -> Option<Result<Run, HarnessError>> {
        let options = (self.options)();
        request.auto_compact_window = options.auto_compact_window;
        request.prompt_suggestions = options.prompt_suggestions;
        Some(warm(request, options.binary.as_deref()))
    }

    fn run_text(&self, prompt: String, model: Option<&str>) -> Result<Run, HarnessError> {
        run_text(prompt, model, (self.options)().binary.as_deref())
    }

    fn commands<'a>(&'a self, cwd: &'a str) -> BoxFuture<'a, Result<Vec<SlashCommand>, HarnessError>> {
        let binary = (self.options)().binary;
        Box::pin(async move { commands(cwd, binary.as_deref()).await })
    }
}

/// The `claude` binary: `binary` when given, else on PATH or where its
/// installers put it.
pub fn find(binary: Option<&Path>) -> Result<PathBuf, HarnessError> {
    cli::find(NAME, binary, || {
        let home = cli::home_dir();
        let mut paths = Vec::new();
        if cfg!(windows) {
            if let Some(home) = &home {
                paths.push(home.join(r".local\bin\claude.exe"));
            }
            if let Some(appdata) = std::env::var_os("APPDATA") {
                paths.push(PathBuf::from(appdata).join(r"npm\claude.cmd"));
            }
        } else {
            if let Some(home) = &home {
                paths.push(home.join(".local/bin/claude"));
                paths.push(home.join(".claude/local/claude"));
            }
            paths.push("/opt/homebrew/bin/claude".into());
            paths.push("/usr/local/bin/claude".into());
        }
        paths
    })
}

const ARGS: [&str; 7] = [
    "--print",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    // Required alongside `--print --output-format stream-json`.
    "--verbose",
    "--include-partial-messages",
];

/// The CLI permission mode an access mode works in. Full access stays in
/// `default` and allows every call when asked, so no run launches with a
/// skip-permissions flag (the CLI refuses those as root outside a sandbox).
fn access_permission_mode(access: AccessMode) -> &'static str {
    match access {
        AccessMode::AutoAcceptEdits => "acceptEdits",
        AccessMode::Supervised | AccessMode::FullAccess => "default",
    }
}

fn permission_mode(access: AccessMode, plan: bool) -> &'static str {
    if plan { "plan" } else { access_permission_mode(access) }
}

/// Starts a `claude` session (`binary`, or the one [`find`] finds) with
/// `request.prompt` as its first turn. Must be called from inside a tokio
/// runtime.
pub fn run(request: RunRequest, binary: Option<&Path>) -> Result<Run, HarnessError> {
    start(request, binary, Launch::Chat)
}

/// Starts a `claude` session for `request` with no prompt yet
/// (`request.prompt` is unused): the CLI boots, and the first prompt sent
/// ([`RunHandle::send`]) starts its first turn. Must be called from inside a
/// tokio runtime.
///
/// [`RunHandle::send`]: crate::RunHandle::send
pub fn warm(request: RunRequest, binary: Option<&Path>) -> Result<Run, HarnessError> {
    start(request, binary, Launch::Warm)
}

/// Starts a one-turn text run (a chat title, a branch name) that answers
/// `prompt` with `model` (the CLI's default when `None`): [`TEXT_INSTRUCTIONS`]
/// as its system prompt, no tools, MCP servers or settings, nothing saved,
/// and no `initialize` round trip. It runs in an empty scratch folder, so no
/// project instructions apply. Close it once its turn is done.
///
/// [`TEXT_INSTRUCTIONS`]: crate::TEXT_INSTRUCTIONS
pub fn run_text(prompt: String, model: Option<&str>, binary: Option<&Path>) -> Result<Run, HarnessError> {
    start(crate::text_request(NAME, prompt, model)?, binary, Launch::Text)
}

/// What a session starts as.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Launch {
    /// A chat's, with its first prompt.
    Chat,
    /// A chat's, its first prompt to come.
    Warm,
    /// A [`run_text`] run.
    Text,
}

/// The launch flags beyond [`ARGS`] for a chat's run.
fn launch_args(request: &RunRequest) -> Vec<String> {
    let mut args: Vec<String> = vec![
        // Routes `can_use_tool` (and `AskUserQuestion` with it) to us.
        "--permission-prompt-tool".into(),
        "stdio".into(),
        "--permission-mode".into(),
        permission_mode(request.config.access, request.config.plan).into(),
        // Headless runs omit thinking text otherwise: the blocks stream
        // empty, with only a signature.
        "--thinking-display".into(),
        "summarized".into(),
    ];
    if let Some(session) = request.resume.as_deref().filter(|s| !s.is_empty()) {
        args.extend(["--resume".into(), session.into()]);
    }
    args.extend(config_args(&request.config, request.auto_compact_window));
    // `request.mcp` goes in by control request, not `--mcp-config` (see the
    // module docs).
    if request.prompt_suggestions {
        args.extend(["--prompt-suggestions".into(), "true".into()]);
    }
    args
}

fn start(request: RunRequest, binary: Option<&Path>, launch: Launch) -> Result<Run, HarnessError> {
    let text = launch == Launch::Text;
    let exe = find(binary)?;
    let mut cmd = overrides::command(&exe);
    cmd.args(ARGS)
        // Set when VespCode itself runs inside Claude Code; the child would
        // otherwise think it's nested.
        .env_remove("CLAUDECODE")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(cwd) = cli::working_dir(&request.cwd) {
        cmd.current_dir(cwd);
    }
    if text {
        cmd.args(config_args(&request.config, None));
        cmd.args([
            "--system-prompt",
            crate::TEXT_INSTRUCTIONS,
            "--tools",
            "",
            "--mcp-config",
            r#"{"mcpServers":{}}"#,
            "--setting-sources",
            "",
            "--no-session-persistence",
        ]);
        // An administrator's managed MCP config decides which servers run.
        if !managed_mcp_config() {
            cmd.arg("--strict-mcp-config");
        }
    } else {
        cmd.args(launch_args(&request));
        cmd.args(overrides::launch_args());
        // Otherwise the CLI also gates them on a flag of its own and backs
        // off once 20 in a row (across all the user's Claude Code sessions)
        // went unused; the setting that asked for them wins, unless the user
        // set this themselves.
        if request.prompt_suggestions && overrides::env_var(SUGGESTIONS_ENV).is_none() {
            cmd.env(SUGGESTIONS_ENV, "true");
        }
    }
    let mut child = cmd.spawn().map_err(|e| HarnessError::Spawn(NAME, e))?;
    let stdin = child.stdin.take().expect("piped stdin");
    let stdout = child.stdout.take().expect("piped stdout");
    let stderr = StderrTail::collect(child.stderr.take().expect("piped stderr"));

    let (stdin_tx, stdin_rx) = mpsc::unbounded_channel::<String>();
    tokio::spawn(cli::write_stdin(stdin, stdin_rx));
    if !text {
        let _ = stdin_tx.send(wire::initialize_line(INITIALIZE_ID, request.prompt_suggestions));
        if request.mcp.is_some() {
            let _ = stdin_tx.send(wire::mcp_set_servers_line(MCP_ID, mcp_servers(request.mcp.as_ref())));
        }
    }

    // Rewriting a `$skill` needs the command list `initialize` answers with.
    let hold = launch == Launch::Chat && request.prompt.contains('$');
    let first = (launch != Launch::Warm).then_some((request.prompt, request.attachments));
    let (events_tx, events) = mpsc::channel(256);
    let (handle, commands) = RunHandle::new();
    let session = Session {
        child,
        stdout: BufReader::new(stdout).lines(),
        stdin: Some(stdin_tx),
        commands,
        events: events_tx,
        normalizer: Normalizer::default(),
        stderr,
        turns: usize::from(first.is_some()),
        woken: false,
        text,
        resumed: request.resume.as_deref().is_some_and(|s| !s.is_empty()),
        controls_sent: 0,
        interrupt_deadline: None,
        first,
        first_deadline: hold.then(|| Instant::now() + INITIALIZE_WAIT),
        pending: HashMap::new(),
        access: request.config.access,
        plan: request.config.plan,
        allowed: HashSet::new(),
        attachments: HashSet::new(),
        advertised: Vec::new(),
        listed: Vec::new(),
        completed: false,
    };
    tokio::spawn(session.run());
    Ok(Run { events, handle })
}

/// An administrator's `managed-mcp.json`, which the CLI insists on.
fn managed_mcp_config() -> bool {
    let path = if cfg!(target_os = "macos") {
        "/Library/Application Support/ClaudeCode/managed-mcp.json"
    } else if cfg!(windows) {
        r"C:\Program Files\ClaudeCode\managed-mcp.json"
    } else {
        "/etc/claude-code/managed-mcp.json"
    };
    Path::new(path).is_file()
}

/// The commands and skills Claude offers in `cwd`, for the composer before a
/// chat's run has listed them: a CLI started just for its `initialize`
/// answer (no prompt, so no model turn and no MCP servers), then stopped.
/// Reused for a minute per folder.
pub async fn commands(cwd: &str, binary: Option<&Path>) -> Result<Vec<SlashCommand>, HarnessError> {
    let cached = PROBES
        .lock()
        .unwrap()
        .get(cwd)
        .filter(|(at, _)| at.elapsed() < PROBE_TTL)
        .map(|(_, advertised)| advertised.clone());
    let advertised = match cached {
        Some(advertised) => advertised,
        None => {
            let advertised = probe(&find(binary)?, cwd).await?;
            PROBES
                .lock()
                .unwrap()
                .insert(cwd.to_owned(), (std::time::Instant::now(), advertised.clone()));
            advertised
        }
    };
    let known = KNOWN_SKILLS.lock().unwrap();
    Ok(commands::classify(&advertised, known.as_ref()))
}

async fn probe(exe: &Path, cwd: &str) -> Result<Vec<commands::Advertised>, HarnessError> {
    let mut cmd = overrides::command(exe);
    cmd.args(&ARGS[..6]).args(["--mcp-config", r#"{"mcpServers":{}}"#]);
    if !managed_mcp_config() {
        cmd.arg("--strict-mcp-config");
    }
    cmd.env_remove("CLAUDECODE")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    if let Some(cwd) = cli::working_dir(cwd) {
        cmd.current_dir(cwd);
    }
    let mut child = cmd.spawn().map_err(|e| HarnessError::Spawn(NAME, e))?;
    // Kept open until the answer: closing stdin ends the CLI first.
    let mut stdin = child.stdin.take().expect("piped stdin");
    let mut lines = BufReader::new(child.stdout.take().expect("piped stdout")).lines();
    let answer = tokio::time::timeout(PROBE_TIMEOUT, async {
        let mut line = wire::initialize_line(INITIALIZE_ID, false);
        line.push('\n');
        stdin
            .write_all(line.as_bytes())
            .await
            .map_err(|e| HarnessError::Spawn(NAME, e))?;
        while let Ok(Some(line)) = lines.next_line().await {
            let Ok(Frame::ControlResponse(response)) = wire::parse_frame(line.trim()) else {
                continue;
            };
            if response.response.request_id != INITIALIZE_ID {
                continue;
            }
            let list = response.response.response.get("commands").and_then(Value::as_array);
            return Ok(list.map(|l| commands::parse(l)).unwrap_or_default());
        }
        Err(HarnessError::Probe("Claude exited before listing its commands.".into()))
    })
    .await;
    // It answers before a login refresh it started is saved.
    retire(child, stdin, lines.into_inner());
    answer.unwrap_or_else(|_| Err(HarnessError::Probe("Claude didn't list its commands.".into())))
}

struct Session {
    child: Child,
    stdout: Lines<BufReader<ChildStdout>>,
    /// Lines for the CLI; `None` once closing.
    stdin: Option<mpsc::UnboundedSender<String>>,
    commands: mpsc::UnboundedReceiver<RunCommand>,
    events: mpsc::Sender<AgentEvent>,
    normalizer: Normalizer,
    stderr: StderrTail,
    /// Prompts written (or held) whose turn hasn't ended yet.
    turns: usize,
    /// The turn running is one the CLI started on its own.
    woken: bool,
    /// A [`run_text`] run.
    text: bool,
    /// Picks up an earlier session.
    resumed: bool,
    /// Our own control requests, for unique ids.
    controls_sent: u64,
    /// Set while an interrupt waits for its turn to end.
    interrupt_deadline: Option<Instant>,
    /// The first prompt and its files until written: at once, or once
    /// `initialize` answers when it names a `$skill`. None for a warm run.
    first: Option<(String, Vec<String>)>,
    first_deadline: Option<Instant>,
    /// `can_use_tool` requests waiting on the user, by request id.
    pending: HashMap<String, Pending>,
    /// What tool calls may do without asking.
    access: AccessMode,
    /// Turns start in plan mode.
    plan: bool,
    /// Calls the user allowed for the rest of the session ([`approval::key`]).
    allowed: HashSet<String>,
    /// Paths of every file sent this session: reading one never asks.
    attachments: HashSet<String>,
    /// The CLI's command list, as last given.
    advertised: Vec<commands::Advertised>,
    /// The commands as last reported.
    listed: Vec<SlashCommand>,
    /// The last turn completed and none runs now: a `prompt_suggestion` for
    /// it is offered.
    completed: bool,
}

impl Session {
    async fn run(mut self) {
        if self.first_deadline.is_none() {
            self.write_first().await;
        }
        let mut commands_open = true;
        loop {
            let outcome = tokio::select! {
                line = self.stdout.next_line() => match line {
                    Ok(Some(line)) => self.on_line(&line).await,
                    // EOF or a broken pipe: the process is exiting.
                    Ok(None) | Err(_) => break,
                },
                command = self.commands.recv(), if commands_open => match command {
                    Some(command) => self.on_command(command).await,
                    None => {
                        // Every handle dropped.
                        commands_open = false;
                        self.close_stdin();
                        Ok(())
                    }
                },
                _ = sleep_until(self.interrupt_deadline) => self.end_turn(DoneStatus::Interrupted).await,
                _ = sleep_until(self.first_deadline) => {
                    self.write_first().await;
                    Ok(())
                }
            };
            if outcome.is_err() {
                // Nobody listens any more.
                let Session {
                    child, stdin, stdout, ..
                } = self;
                retire(child, stdin, stdout.into_inner());
                return;
            }
        }
        self.finish().await;
    }

    async fn on_line(&mut self, line: &str) -> Result<(), Gone> {
        let Ok(frame) = wire::parse_frame(line.trim()) else {
            return Ok(()); // Not JSON: stray CLI output.
        };
        match frame {
            Frame::ControlRequest(request) => self.on_control_request(request).await,
            Frame::ControlResponse(response) => {
                let body = response.response;
                if body.request_id == INITIALIZE_ID {
                    if let Some(list) = body.response.get("commands").and_then(Value::as_array) {
                        self.advertised = commands::parse(list);
                    }
                    self.write(wire::context_usage_line(CONTEXT_USAGE_ID));
                    self.write_first().await;
                    self.report_commands().await?;
                } else if body.request_id == CONTEXT_USAGE_ID || body.request_id == CONTEXT_BREAKDOWN_ID {
                    let starting = body.request_id == CONTEXT_USAGE_ID;
                    let window = wire::context_usage_window(&body.response).filter(|_| starting);
                    // MCP servers aren't connected yet as it starts, so a
                    // resumed chat keeps what its last turn ended with.
                    let breakdown =
                        wire::context_breakdown(&body.response).filter(|_| !(starting && self.resumed));
                    if window.is_some() || breakdown.is_some() {
                        self.emit(AgentEvent::ContextUsage {
                            tokens: None,
                            window,
                            breakdown,
                        })
                        .await?;
                    }
                }
                Ok(())
            }
            Frame::System(f) if f.subtype == "commands_changed" => {
                if let Some(list) = &f.commands {
                    self.advertised = commands::parse(list);
                    self.report_commands().await?;
                }
                Ok(())
            }
            Frame::PromptSuggestion(f) => {
                let text = f.suggestion.trim();
                if self.completed && self.turns == 0 && self.stdin.is_some() && !text.is_empty() {
                    self.emit(AgentEvent::PromptSuggestion { text: text.into() }).await?;
                }
                Ok(())
            }
            // Nothing in flight: what's left of a turn already reported
            // ended (an interrupt that settled without it).
            Frame::Result(_) if self.turns == 0 => Ok(()),
            frame => {
                if let Frame::System(f) = &frame
                    && f.subtype == "init"
                {
                    if let Some(skills) = &f.skills {
                        *KNOWN_SKILLS.lock().unwrap() = Some(skills.iter().cloned().collect());
                        self.report_commands().await?;
                    }
                    // A turn we didn't start: background work ended between
                    // turns and the CLI woke the model on its own.
                    if self.turns == 0 && self.stdin.is_some() {
                        self.turns = 1;
                        self.woken = true;
                        let finished = self.normalizer.start_background_turn();
                        self.emit(AgentEvent::BackgroundTurn { finished }).await?;
                    }
                }
                let (events, end) = self.normalizer.frame(frame);
                for event in events {
                    // Between turns only session state and subagents still
                    // working in the background have anything to say.
                    let between = self.turns == 0;
                    if between && !matches!(event, AgentEvent::BackgroundTasks { .. } | AgentEvent::Subagent { .. }) {
                        continue;
                    }
                    self.emit(event).await?;
                }
                let Some(end) = end else {
                    return Ok(());
                };
                // A turn background work woke, taken for the prompt's: the
                // CLI ran it first. The prompt's own turn is still to come.
                if end.woke && !self.woken && end.error.is_none() && self.interrupt_deadline.is_none() {
                    if !end.empty {
                        let finished = self.normalizer.woke_before_prompt();
                        self.emit(AgentEvent::BackgroundTurn { finished }).await?;
                    }
                    return Ok(());
                }
                let status = match end.error {
                    // Stopping fails the turn; that's no error.
                    Some(_) if self.interrupt_deadline.is_some() => DoneStatus::Interrupted,
                    Some(message) => {
                        self.emit(AgentEvent::Error { message }).await?;
                        DoneStatus::Errored
                    }
                    None if self.interrupt_deadline.is_some() => DoneStatus::Interrupted,
                    None => DoneStatus::Completed,
                };
                self.end_turn(status).await
            }
        }
    }

    async fn on_control_request(&mut self, request: ControlRequestFrame) -> Result<(), Gone> {
        if request.request.subtype != "can_use_tool" {
            return Ok(());
        }
        let ControlRequestFrame {
            request_id,
            request: body,
        } = request;
        let reads_attachment = body.tool_name == "Read"
            && body
                .input
                .get("file_path")
                .and_then(Value::as_str)
                .is_some_and(|path| self.attachments.contains(path));
        let asked = if reads_attachment {
            None
        } else {
            approval::ask(&body, self.access, &self.allowed)
        };
        let Some((pending, request)) = asked else {
            self.write(wire::control_response_line(&request_id, wire::allow(body.input)));
            return Ok(());
        };
        self.pending.insert(request_id.clone(), pending);
        self.emit(AgentEvent::InputRequested { request_id, request }).await
    }

    async fn on_command(&mut self, command: RunCommand) -> Result<(), Gone> {
        match command {
            RunCommand::Send { prompt, attachments } => {
                if self.stdin.is_some() {
                    self.write_first().await;
                    if self.turns == 0 {
                        self.enter_plan();
                    }
                    self.turns += 1;
                    self.write_prompt(&prompt, attachments).await;
                }
                Ok(())
            }
            RunCommand::Answer { request_id, response } => {
                let Some(pending) = self.pending.remove(&request_id) else {
                    return Ok(());
                };
                let reply = self.answer(pending, &response);
                self.write(wire::control_response_line(&request_id, reply));
                self.emit(AgentEvent::InputResolved {
                    request_id,
                    response: Some(response),
                })
                .await
            }
            RunCommand::SetModes { access, plan } => {
                if (access, plan) != (self.access, self.plan) {
                    self.access = access;
                    self.plan = plan;
                    let id = self.control_id("vespcode_mode");
                    self.write(wire::set_permission_mode_line(&id, permission_mode(access, plan)));
                }
                Ok(())
            }
            RunCommand::StopTask { task_id } => {
                let id = self.control_id("vespcode_stop");
                self.write(wire::stop_task_line(&id, &task_id));
                Ok(())
            }
            RunCommand::SetMcp(server) => {
                let id = self.control_id(MCP_ID);
                self.write(wire::mcp_set_servers_line(&id, mcp_servers(server.as_ref())));
                Ok(())
            }
            RunCommand::Interrupt => {
                if self.turns == 0 || self.interrupt_deadline.is_some() {
                    return Ok(());
                }
                if self.first.take().is_some() {
                    // Never written: nothing to stop.
                    self.first_deadline = None;
                    return self.end_turn(DoneStatus::Interrupted).await;
                }
                let id = self.control_id("vespcode_interrupt");
                self.write(wire::interrupt_line(&id));
                // Whatever the turn waited on is refused, so it can stop.
                for request_id in std::mem::take(&mut self.pending).into_keys() {
                    let reply = wire::deny("The user stopped the turn.");
                    self.write(wire::control_response_line(&request_id, reply));
                }
                self.interrupt_deadline = Some(Instant::now() + INTERRUPT_SETTLE);
                Ok(())
            }
            RunCommand::Close => {
                self.close_stdin();
                Ok(())
            }
        }
    }

    /// The control response the user's answer makes.
    fn answer(&mut self, pending: Pending, response: &InputResponse) -> Value {
        match (pending, response) {
            (Pending::Questions { input, questions }, InputResponse::Questions { answers }) => {
                wire::allow(input_with_answers(&input, &questions, answers))
            }
            (Pending::Approval { input, key, rules }, InputResponse::Approval { decision }) => match decision {
                ApprovalDecision::Allow => wire::allow(input),
                ApprovalDecision::AllowSession => {
                    self.allowed.insert(key);
                    match rules {
                        Some(rules) => wire::allow_with(input, rules),
                        None => wire::allow(input),
                    }
                }
                ApprovalDecision::Deny => wire::deny(approval::DENIED),
            },
            (Pending::Plan { input }, InputResponse::Plan { approve: true, .. }) => {
                // Implementing leaves plan mode for the access mode.
                self.plan = false;
                wire::exit_plan(input, access_permission_mode(self.access))
            }
            (Pending::Plan { .. }, InputResponse::Plan { feedback, .. }) => {
                let feedback = feedback.as_deref().map(str::trim).filter(|f| !f.is_empty());
                wire::deny(&match feedback {
                    Some(feedback) => format!("The user wants to keep planning. Their feedback: {feedback}"),
                    None => "The user wants to keep planning. Refine the plan before asking again.".into(),
                })
            }
            // An answer of the wrong kind allows nothing.
            _ => wire::deny(approval::DENIED),
        }
    }

    /// Reports the commands, split by the skills known now, when that
    /// changed what was last reported.
    async fn report_commands(&mut self) -> Result<(), Gone> {
        let listed = {
            let known = KNOWN_SKILLS.lock().unwrap();
            commands::classify(&self.advertised, known.as_ref())
        };
        if listed.is_empty() || listed == self.listed {
            return Ok(());
        }
        self.listed = listed.clone();
        self.emit(AgentEvent::AvailableCommands { commands: listed }).await
    }

    /// Writes the held first prompt, if it's still held.
    async fn write_first(&mut self) {
        self.first_deadline = None;
        if let Some((prompt, files)) = self.first.take() {
            self.write_prompt(&prompt, files).await;
        }
    }

    /// Writes a user turn: `$skill`s as Claude takes them, the attachments'
    /// paths listed under the prompt, and the images among them inline.
    async fn write_prompt(&mut self, prompt: &str, files: Vec<String>) {
        let skills = {
            let known = KNOWN_SKILLS.lock().unwrap();
            commands::skill_names(&self.advertised, known.as_ref())
        };
        let prompt = commands::skill_prompt(prompt, &skills);
        let images = attachments::load_images(&files).await;
        let text = attachments::prompt_with_attachments(&prompt, &files);
        self.attachments.extend(files);
        self.write(wire::user_line(&text, &images));
    }

    /// Puts the CLI back in plan mode for a turn about to start: approving
    /// the last plan left it in the access mode.
    fn enter_plan(&mut self) {
        if self.plan {
            let id = self.control_id("vespcode_mode");
            self.write(wire::set_permission_mode_line(&id, "plan"));
        }
    }

    fn control_id(&mut self, prefix: &str) -> String {
        self.controls_sent += 1;
        format!("{prefix}_{}", self.controls_sent)
    }

    async fn end_turn(&mut self, status: DoneStatus) -> Result<(), Gone> {
        self.turns = self.turns.saturating_sub(1);
        self.woken = false;
        self.completed = status == DoneStatus::Completed && self.turns == 0;
        self.interrupt_deadline = None;
        self.normalizer.end_turn();
        // Nothing can answer these any more; `Done` settles their parts.
        self.pending.clear();
        // A prompt written mid-turn starts next.
        if self.turns > 0 {
            self.enter_plan();
        }
        if !self.text {
            self.write(wire::context_usage_line(CONTEXT_BREAKDOWN_ID));
        }
        self.emit(AgentEvent::Done { status }).await
    }

    /// ⚠ Closing stdin ends the CLI, which then waits only 2s for a login
    /// refresh in flight: it closes once none is.
    fn close_stdin(&mut self) {
        if let Some(stdin) = self.stdin.take() {
            tokio::spawn(async move {
                refresh_lock::settle().await;
                drop(stdin);
            });
        }
    }

    /// The process exited. A turn still in flight ends here.
    async fn finish(mut self) {
        self.stdin = None;
        let status = wait_or_kill(&mut self.child).await;
        if self.turns > 0 {
            let stopping = self.interrupt_deadline.is_some();
            cli::end_cut_turn(&self.events, stopping, "Claude", &self.stderr, status).await;
        }
    }

    fn write(&self, line: String) {
        if let Some(stdin) = &self.stdin {
            let _ = stdin.send(line);
        }
    }

    async fn emit(&self, event: AgentEvent) -> Result<(), Gone> {
        self.events.send(event).await.map_err(|_| Gone)
    }
}

/// The tool input with `answers` added, keyed by question text: a string
/// for single-select, comma-joined labels for multi-select.
fn input_with_answers(input: &Value, questions: &[UserInputQuestion], answers: &[UserInputAnswer]) -> Value {
    let mut updated = input.as_object().cloned().unwrap_or_default();
    let by_question = questions
        .iter()
        .map(|q| {
            let labels = answers
                .iter()
                .find(|a| a.question_id == q.id)
                .map(|a| a.labels.join(", "))
                .unwrap_or_default();
            (q.question.clone(), Value::String(labels))
        })
        .collect();
    updated.insert("answers".into(), Value::Object(by_question));
    Value::Object(updated)
}

/// Waits (at most 40s) until no Claude process is refreshing the login:
/// ⚠ what stopping the app has to wait for.
pub async fn settle_refresh() {
    refresh_lock::settle().await;
}

/// Ends a session nobody listens to: stdin closes once no login refresh is
/// in flight, and the CLI gets its grace to exit. Its stdout is drained
/// until then.
fn retire<T: Send + 'static>(mut child: Child, stdin: T, mut stdout: impl AsyncRead + Unpin + Send + 'static) {
    tokio::spawn(async move {
        tokio::spawn(async move {
            let _ = tokio::io::copy(&mut stdout, &mut tokio::io::sink()).await;
        });
        refresh_lock::settle().await;
        drop(stdin);
        let _ = wait_or_kill(&mut child).await;
    });
}

/// Waits [`cli::EXIT_GRACE`] for `child` to exit, then kills its tree —
/// ⚠ never while a login refresh is in flight.
async fn wait_or_kill(child: &mut Child) -> Option<std::process::ExitStatus> {
    if let Ok(status) = tokio::time::timeout(cli::EXIT_GRACE, child.wait()).await {
        return status.ok();
    }
    refresh_lock::settle().await;
    if let Ok(Some(status)) = child.try_wait() {
        return Some(status);
    }
    cli::kill_tree(child).await;
    None
}

/// The `servers` of an `mcp_set_servers` request for an injected server (an
/// empty map for none). `timeout` (ms) is how long one of its tool calls may
/// run.
fn mcp_servers(mcp: Option<&vespcode_proto::McpServer>) -> Value {
    let mut servers = serde_json::Map::new();
    if let Some(mcp) = mcp {
        let config = serde_json::json!({
            "type": "stdio",
            "command": mcp.command,
            "args": mcp.args,
            "env": mcp.env,
            "timeout": vespcode_proto::McpServer::TOOL_TIMEOUT_SECS * 1000,
        });
        servers.insert(mcp.name.clone(), config);
    }
    Value::Object(servers)
}

#[cfg(test)]
mod tests {
    use vespcode_proto::UserInputOption;
    use serde_json::json;

    use super::*;

    #[test]
    fn launch_args_follow_the_config() {
        let mut request = RunRequest {
            resume: Some("s1".into()),
            ..RunRequest::default()
        };
        let args = launch_args(&request).join(" ");
        assert!(args.starts_with("--permission-prompt-tool stdio --permission-mode default --thinking-display summarized --resume s1"));
        request.config.access = AccessMode::AutoAcceptEdits;
        assert!(launch_args(&request).join(" ").contains("--permission-mode acceptEdits"));
        request.config.plan = true;
        assert!(launch_args(&request).join(" ").contains("--permission-mode plan"));
        assert!(!launch_args(&request).join(" ").contains("--prompt-suggestions"));
        request.prompt_suggestions = true;
        assert!(launch_args(&request).join(" ").contains("--prompt-suggestions true"));
    }

    #[test]
    fn our_mcp_server_is_set_by_control_request() {
        let mcp = vespcode_proto::McpServer {
            name: "vespcode".into(),
            command: "/opt/vespcode".into(),
            args: vec!["mcp".into()],
            env: [("VESPCODE_CHAT_ID".to_owned(), "c1".to_owned())].into(),
        };
        let request = RunRequest {
            mcp: Some(mcp.clone()),
            ..RunRequest::default()
        };
        assert!(!launch_args(&request).iter().any(|a| a == "--mcp-config"));
        let line: Value = serde_json::from_str(&wire::mcp_set_servers_line("m", mcp_servers(Some(&mcp)))).unwrap();
        assert_eq!(line["request"]["subtype"], "mcp_set_servers");
        let server = &line["request"]["servers"]["vespcode"];
        assert_eq!(server["type"], "stdio");
        assert_eq!(server["command"], "/opt/vespcode");
        assert_eq!(server["env"]["VESPCODE_CHAT_ID"], "c1");
        assert_eq!(server["timeout"], vespcode_proto::McpServer::TOOL_TIMEOUT_SECS * 1000);
        assert_eq!(mcp_servers(None), json!({}));
    }

    #[test]
    fn prompt_suggestions_are_asked_for_and_parsed() {
        let init: Value = serde_json::from_str(&wire::initialize_line("i", true)).unwrap();
        assert_eq!(init["request"]["promptSuggestions"], true);
        let init: Value = serde_json::from_str(&wire::initialize_line("i", false)).unwrap();
        assert!(init["request"].get("promptSuggestions").is_none());
        let line = r#"{"type":"prompt_suggestion","suggestion":"expand step 2","uuid":"u","session_id":"s"}"#;
        let Ok(Frame::PromptSuggestion(frame)) = wire::parse_frame(line) else {
            panic!("not a prompt suggestion");
        };
        assert_eq!(frame.suggestion, "expand step 2");
    }

    #[test]
    fn answers_go_back_keyed_by_question() {
        let input = json!({ "questions": [{ "question": "Which one?" }, { "question": "Also?" }] });
        let option = |label: &str| UserInputOption {
            label: label.into(),
            description: None,
        };
        let questions = vec![
            UserInputQuestion {
                id: "q0".into(),
                header: "Fix".into(),
                question: "Which one?".into(),
                options: vec![option("A"), option("B")],
                multi_select: false,
            },
            UserInputQuestion {
                id: "q1".into(),
                header: "More".into(),
                question: "Also?".into(),
                options: vec![option("X"), option("Y")],
                multi_select: true,
            },
        ];
        let answers = vec![
            UserInputAnswer {
                question_id: "q0".into(),
                labels: vec!["B".into()],
            },
            UserInputAnswer {
                question_id: "q1".into(),
                labels: vec!["X".into(), "Y".into()],
            },
        ];
        let updated = input_with_answers(&input, &questions, &answers);
        assert_eq!(updated["answers"], json!({ "Which one?": "B", "Also?": "X, Y" }));
        assert!(updated["questions"].is_array());
    }
}
