//! App-server notifications → [`AgentEvent`]s.
//!
//! Turn lifecycle (`turn/started`, `turn/completed` on the main thread) is
//! the session's business; this turns items and deltas into transcript
//! events. A subagent's thread is followed once its spawn names it (a
//! `collabAgentToolCall` `spawnAgent`, or, from Codex's v2 agents on, a
//! `subAgentActivity` item), at any depth, and its events come out wrapped
//! in [`AgentEvent::Subagent`] under that spawn. A plan (plan mode) isn't
//! text: it's kept for the question that offers it.

use std::collections::{HashMap, HashSet};

use vespcode_proto::{AgentEvent, CompactionStatus, DoneStatus, TodoItem, TodoStatus, ToolCall};
use serde_json::{Value, json};

/// How much of one command's output goes out as it prints: past that, its
/// result brings the rest (a long build would fill the journal otherwise).
const OUTPUT_FORWARD_MAX: usize = 256 * 1024;

#[derive(Default)]
pub(super) struct Normalizer {
    /// The run's own thread.
    thread_id: String,
    /// Subagent threads, by thread id.
    children: HashMap<String, Child>,
    /// What each thread streamed last, for separating text blocks.
    last: HashMap<String, Last>,
    /// Items whose deltas came: their completion repeats nothing.
    streamed: HashSet<String>,
    /// Final answers whose deltas are held back: one came already this
    /// turn, and a retry after a dropped stream sends it again under a new
    /// id. Shown at completion unless it's the same text.
    held: HashSet<String>,
    /// The turn's completed final answers, per thread.
    finals: HashMap<String, Vec<String>>,
    /// Each call as last reported, so a completion repeats only what changed.
    calls: HashMap<String, ToolCall>,
    /// A file change item's paths, for its approval.
    paths: HashMap<String, Vec<String>>,
    /// Commands still running: item id → (thread, process id), for
    /// stopping them with the turn.
    processes: HashMap<String, (String, String)>,
    /// How much of each command's output went out as it printed.
    output_sent: HashMap<String, usize>,
    /// MCP servers already reported as failing to start.
    failed_servers: HashSet<String>,
    /// The turn's plan (plan mode), as far as it came.
    pub plan: String,
    /// The last error the server gave up on, for a failed turn without one.
    pub last_error: Option<String>,
    /// The turn is a `/compact`: a compaction in it isn't automatic.
    pub compact_turn: bool,
}

/// A subagent's thread.
struct Child {
    /// The spawn call its events go under.
    tool_id: String,
    /// Its turn in flight.
    turn: Option<String>,
}

#[derive(Clone, PartialEq)]
enum Last {
    Text(String),
    /// Item, whether it's raw content (not the summary), part index.
    Reasoning(String, bool, i64),
    Other,
}

impl Normalizer {
    pub(super) fn new(thread_id: String) -> Self {
        Self {
            thread_id,
            ..Self::default()
        }
    }

    /// The call an item shows as (its first, for a file change), for its
    /// approval.
    pub(super) fn call(&self, item_id: &str) -> Option<&ToolCall> {
        self.calls
            .get(item_id)
            .or_else(|| self.calls.get(&format!("{item_id}:0")))
    }

    /// The files an item changes.
    pub(super) fn paths(&self, item_id: &str) -> &[String] {
        self.paths.get(item_id).map(Vec::as_slice).unwrap_or_default()
    }

    /// Clears per-turn state.
    pub(super) fn start_turn(&mut self) {
        self.plan.clear();
        self.compact_turn = false;
        self.last_error = None;
        self.streamed.clear();
        self.held.clear();
        self.finals.clear();
        self.last.remove(&self.thread_id);
    }

    /// Commands still running, as (thread, process id).
    pub(super) fn running_processes(&self) -> Vec<(String, String)> {
        self.processes.values().cloned().collect()
    }

    /// Subagents' turns in flight, as (thread, turn id).
    pub(super) fn child_turns(&self) -> Vec<(String, String)> {
        self.children
            .iter()
            .filter_map(|(thread, child)| Some((thread.clone(), child.turn.clone()?)))
            .collect()
    }

    pub(super) fn notification(&mut self, method: &str, params: &Value) -> Vec<AgentEvent> {
        let thread = str_field(params, "threadId").unwrap_or_default().to_owned();
        if thread.is_empty() || thread == self.thread_id {
            return self.events(method, params, &thread, true);
        }
        if !self.children.contains_key(&thread) {
            return Vec::new(); // Some other thread's traffic.
        }
        let events = match method {
            "turn/started" => {
                if let Some(child) = self.children.get_mut(&thread) {
                    child.turn = str_field(&params["turn"], "id").map(str::to_owned);
                }
                self.finals.remove(&thread);
                Vec::new()
            }
            "turn/completed" => return self.child_ended(&thread, &params["turn"]),
            _ => self.events(method, params, &thread, false),
        };
        self.wrap(&thread, events)
    }

    /// A subagent's turn ended: its error, if it failed, and its end.
    fn child_ended(&mut self, thread: &str, turn: &Value) -> Vec<AgentEvent> {
        let Some(child) = self.children.get_mut(thread) else {
            return Vec::new();
        };
        child.turn = None;
        let status = turn_status(turn);
        let mut events = Vec::new();
        if status == DoneStatus::Errored
            && let Some(message) = str_field(&turn["error"], "message").filter(|m| !m.is_empty())
        {
            events.push(AgentEvent::Error {
                message: message.to_owned(),
            });
        }
        events.push(AgentEvent::Done { status });
        self.wrap(thread, events)
    }

    /// `thread`'s events as the transcript takes them: the run's own as
    /// they are, a subagent's under its spawn.
    fn wrap(&self, thread: &str, events: Vec<AgentEvent>) -> Vec<AgentEvent> {
        if thread.is_empty() || thread == self.thread_id {
            return events;
        }
        let Some(child) = self.children.get(thread) else {
            return Vec::new();
        };
        events
            .into_iter()
            .map(|event| AgentEvent::Subagent {
                parent_tool_id: child.tool_id.clone(),
                event: Box::new(event),
            })
            .collect()
    }

    /// Follows `child`'s thread under the spawn call `tool_id`.
    fn adopt(&mut self, child: &str, tool_id: &str) {
        if child.is_empty() || child == self.thread_id || self.children.contains_key(child) {
            return;
        }
        self.children.insert(
            child.to_owned(),
            Child {
                tool_id: tool_id.to_owned(),
                turn: None,
            },
        );
    }

    fn events(&mut self, method: &str, params: &Value, thread: &str, main: bool) -> Vec<AgentEvent> {
        let item_id = str_field(params, "itemId").unwrap_or_default();
        let delta = str_field(params, "delta").unwrap_or_default();
        match method {
            "item/agentMessage/delta" => {
                if self.held.contains(item_id) {
                    return Vec::new();
                }
                self.text(thread, item_id, delta).into_iter().collect()
            }
            "item/plan/delta" => {
                self.streamed.insert(item_id.to_owned());
                self.plan.push_str(delta);
                Vec::new()
            }
            "item/reasoning/summaryTextDelta" => {
                let index = params["summaryIndex"].as_i64().unwrap_or(0);
                self.reasoning(thread, item_id, false, index, delta).into_iter().collect()
            }
            "item/reasoning/textDelta" => {
                let index = params["contentIndex"].as_i64().unwrap_or(0);
                self.reasoning(thread, item_id, true, index, delta).into_iter().collect()
            }
            "item/started" => self.item(&params["item"], thread, main, false),
            "item/completed" => self.item(&params["item"], thread, main, true),
            "turn/plan/updated" => {
                let turn = str_field(params, "turnId").unwrap_or_default();
                let items = params["plan"]
                    .as_array()
                    .map(Vec::as_slice)
                    .unwrap_or_default()
                    .iter()
                    .map(|step| TodoItem {
                        text: str_field(step, "step").unwrap_or_default().to_owned(),
                        status: TodoStatus::parse(str_field(step, "status").unwrap_or_default()),
                    })
                    .collect();
                let id = format!("plan-{turn}");
                self.last.insert(thread.to_owned(), Last::Other);
                vec![
                    AgentEvent::ToolCall {
                        id: id.clone(),
                        call: ToolCall::Todo { items },
                    },
                    AgentEvent::ToolResult {
                        id,
                        is_error: false,
                        output: None,
                    },
                ]
            }
            "thread/tokenUsage/updated" if main => {
                let usage = &params["tokenUsage"];
                vec![AgentEvent::ContextUsage {
                    tokens: usage["last"]["totalTokens"].as_u64(),
                    window: usage["modelContextWindow"].as_u64(),
                    breakdown: None,
                }]
            }
            "item/commandExecution/outputDelta" => {
                let sent = self.output_sent.entry(item_id.to_owned()).or_default();
                if delta.is_empty() || *sent >= OUTPUT_FORWARD_MAX {
                    return Vec::new();
                }
                *sent += delta.len();
                vec![AgentEvent::ToolOutput {
                    id: item_id.to_owned(),
                    text: delta.to_owned(),
                }]
            }
            "error" if main => {
                let error = &params["error"];
                let message = str_field(error, "message").unwrap_or_default().trim();
                let details = str_field(error, "additionalDetails").map(str::trim).filter(|d| !d.is_empty());
                let full = match details {
                    Some(details) if !message.contains(details) => format!("{message}\n{details}"),
                    _ => message.to_owned(),
                };
                if params["willRetry"].as_bool() == Some(true) {
                    // Retrying: the chat would look stuck without a word.
                    return (!message.is_empty())
                        .then(|| notice(message.to_owned(), Some("retry")))
                        .into_iter()
                        .collect();
                }
                self.last_error = Some(full).filter(|m| !m.is_empty());
                Vec::new()
            }
            "mcpServer/startupStatus/updated" if main => {
                let name = str_field(params, "name").unwrap_or("An MCP server");
                if str_field(params, "status") != Some("failed") || !self.failed_servers.insert(name.to_owned()) {
                    return Vec::new();
                }
                let message = if str_field(params, "failureReason") == Some("reauthenticationRequired") {
                    format!("The MCP server {name} needs signing in again: run `codex mcp login {name}`.")
                } else {
                    match str_field(params, "error").map(str::trim).filter(|e| !e.is_empty()) {
                        Some(error) => format!("The MCP server {name} didn't start: {error}"),
                        None => format!("The MCP server {name} didn't start."),
                    }
                };
                vec![notice(message, None)]
            }
            "model/rerouted" if main => {
                let to = str_field(params, "toModel").unwrap_or("another model");
                let from = str_field(params, "fromModel").unwrap_or("the chosen model");
                let why = match str_field(params, "reason") {
                    Some("highRiskCyberActivity") => " (flagged as high-risk cyber activity)",
                    _ => "",
                };
                vec![notice(format!("Codex moved this turn from {from} to {to}{why}."), None)]
            }
            "configWarning" => {
                let summary = str_field(params, "summary").unwrap_or_default().trim();
                let message = match str_field(params, "details").map(str::trim).filter(|d| !d.is_empty()) {
                    Some(details) => format!("Codex config: {summary}\n{details}"),
                    None => format!("Codex config: {summary}"),
                };
                (!summary.is_empty()).then(|| notice(message, None)).into_iter().collect()
            }
            "warning" if main => {
                let message = str_field(params, "message").unwrap_or_default().trim();
                (!message.is_empty())
                    .then(|| notice(message.to_owned(), None))
                    .into_iter()
                    .collect()
            }
            _ => Vec::new(),
        }
    }

    fn text(&mut self, thread: &str, item: &str, delta: &str) -> Option<AgentEvent> {
        if delta.is_empty() {
            return None;
        }
        self.streamed.insert(item.to_owned());
        let last = self.last.insert(thread.to_owned(), Last::Text(item.to_owned()));
        let gap = matches!(&last, Some(Last::Text(prev)) if prev != item);
        Some(AgentEvent::TextDelta {
            text: if gap { format!("\n\n{delta}") } else { delta.to_owned() },
        })
    }

    fn reasoning(&mut self, thread: &str, item: &str, raw: bool, index: i64, delta: &str) -> Option<AgentEvent> {
        if delta.is_empty() {
            return None;
        }
        self.streamed.insert(item.to_owned());
        let key = Last::Reasoning(item.to_owned(), raw, index);
        let last = self.last.insert(thread.to_owned(), key.clone());
        let gap = matches!(&last, Some(prev @ Last::Reasoning(..)) if *prev != key);
        Some(AgentEvent::ReasoningDelta {
            text: if gap { format!("\n\n{delta}") } else { delta.to_owned() },
        })
    }

    fn item(&mut self, item: &Value, thread: &str, main: bool, completed: bool) -> Vec<AgentEvent> {
        let id = str_field(item, "id").unwrap_or_default().to_owned();
        let kind = str_field(item, "type").unwrap_or_default();
        match kind {
            "agentMessage" => {
                let last = str_field(item, "phase") == Some("final_answer");
                let finals = self.finals.entry(thread.to_owned()).or_default();
                if !completed {
                    if last && !finals.is_empty() {
                        self.held.insert(id);
                    }
                    return Vec::new();
                }
                let text = str_field(item, "text").unwrap_or_default().to_owned();
                let repeat = last && finals.iter().any(|f| f.trim() == text.trim());
                if last {
                    finals.push(text.clone());
                }
                let held = self.held.remove(&id);
                if repeat || (!held && self.streamed.contains(&id)) {
                    return Vec::new();
                }
                self.text(thread, &id, &text).into_iter().collect()
            }
            "plan" => {
                if completed && main {
                    // The whole plan, whatever its deltas said.
                    self.plan = str_field(item, "text").unwrap_or_default().to_owned();
                }
                Vec::new()
            }
            // `/review`'s findings arrive whole as it leaves review mode.
            "exitedReviewMode" if completed => {
                let review = str_field(item, "review").unwrap_or_default().to_owned();
                self.text(thread, &id, &review).into_iter().collect()
            }
            "contextCompaction" if main => vec![AgentEvent::Compaction {
                status: if completed {
                    CompactionStatus::Completed
                } else {
                    CompactionStatus::Running
                },
                auto: !self.compact_turn,
                before_tokens: None,
                after_tokens: None,
                error: None,
            }],
            "reasoning" => {
                if !completed || self.streamed.contains(&id) {
                    return Vec::new();
                }
                let texts = |key: &str| -> Vec<&str> {
                    item[key]
                        .as_array()
                        .map(Vec::as_slice)
                        .unwrap_or_default()
                        .iter()
                        .filter_map(Value::as_str)
                        .filter(|s| !s.trim().is_empty())
                        .collect()
                };
                // The summary, else the raw thinking when that's all it has.
                let (raw, parts) = match texts("summary") {
                    summary if !summary.is_empty() => (false, summary),
                    _ => (true, texts("content")),
                };
                self.reasoning(thread, &id, raw, 0, &parts.join("\n\n")).into_iter().collect()
            }
            // A v2 subagent: no spawn call, this says it started (and, at
            // once, completed: the spawn returns as the child runs on, as a
            // background agent's does).
            "subAgentActivity" => {
                let child = str_field(item, "agentThreadId").unwrap_or_default().to_owned();
                let mut events = Vec::new();
                // `interacted` for a child unseen yet: one from before a resume.
                let new = matches!(str_field(item, "kind"), Some("started" | "interacted"))
                    && !child.is_empty()
                    && !self.children.contains_key(&child);
                if new {
                    self.adopt(&child, &id);
                    let path = str_field(item, "agentPath").unwrap_or_default();
                    let name = path.rsplit('/').find(|s| !s.is_empty()).unwrap_or("Subagent");
                    let call = ToolCall::Subagent {
                        description: name.replace('_', " "),
                        model: str_field(item, "model").filter(|m| !m.is_empty()).map(str::to_owned),
                        prompt: None,
                        agent: None,
                    };
                    self.calls.insert(id.clone(), call.clone());
                    self.last.insert(thread.to_owned(), Last::Other);
                    events.push(AgentEvent::ToolCall { id: id.clone(), call });
                }
                let spawned_here = self.children.get(&child).is_some_and(|c| c.tool_id == id);
                if completed && spawned_here {
                    events.push(AgentEvent::ToolResult {
                        id,
                        is_error: false,
                        output: None,
                    });
                }
                events
            }
            _ => {
                if kind == "collabAgentToolCall" && str_field(item, "tool") == Some("spawnAgent") {
                    for child in item["receiverThreadIds"].as_array().into_iter().flatten() {
                        if let Some(child) = child.as_str() {
                            self.adopt(child, &id);
                        }
                    }
                }
                if kind == "commandExecution" {
                    if completed {
                        self.output_sent.remove(&id);
                    }
                    match str_field(item, "processId").filter(|p| !p.is_empty()) {
                        Some(process) if !completed => {
                            self.processes.insert(id.clone(), (thread.to_owned(), process.to_owned()));
                        }
                        _ => {
                            self.processes.remove(&id);
                        }
                    }
                }
                let calls = self.tool_calls(item);
                if calls.is_empty() {
                    return Vec::new();
                }
                self.last.insert(thread.to_owned(), Last::Other);
                let mut events = Vec::new();
                for (call_id, call) in calls {
                    if self.calls.get(&call_id) != Some(&call) {
                        self.calls.insert(call_id.clone(), call.clone());
                        events.push(AgentEvent::ToolCall {
                            id: call_id.clone(),
                            call,
                        });
                    }
                    if completed {
                        let (is_error, output) = outcome(item);
                        events.push(AgentEvent::ToolResult {
                            id: call_id,
                            is_error,
                            output,
                        });
                    }
                }
                events
            }
        }
    }

    /// The calls an item shows as: one per changed file for a file change,
    /// else one; none for items that aren't tool calls.
    fn tool_calls(&mut self, item: &Value) -> Vec<(String, ToolCall)> {
        let id = str_field(item, "id").unwrap_or_default().to_owned();
        let one = |call| vec![(id.clone(), call)];
        match str_field(item, "type").unwrap_or_default() {
            "commandExecution" => one(command_call(item)),
            "fileChange" => {
                let changes = item["changes"].as_array().map(Vec::as_slice).unwrap_or_default();
                self.paths.insert(
                    id.clone(),
                    changes
                        .iter()
                        .filter_map(|c| str_field(c, "path").map(str::to_owned))
                        .collect(),
                );
                changes
                    .iter()
                    .enumerate()
                    .map(|(i, change)| {
                        let call_id = if changes.len() == 1 { id.clone() } else { format!("{id}:{i}") };
                        (call_id, file_change(change))
                    })
                    .collect()
            }
            "mcpToolCall" => one(ToolCall::Mcp {
                server: str_field(item, "server").unwrap_or_default().to_owned(),
                tool: str_field(item, "tool").unwrap_or_default().to_owned(),
                input: present(&item["arguments"]),
            }),
            "dynamicToolCall" => one(ToolCall::Unknown {
                name: str_field(item, "tool").unwrap_or("tool").to_owned(),
                input: present(&item["arguments"]),
            }),
            "collabAgentToolCall" => {
                let prompt = str_field(item, "prompt").map(str::to_owned);
                one(match str_field(item, "tool") {
                    Some("spawnAgent") => ToolCall::Subagent {
                        description: prompt
                            .as_deref()
                            .and_then(|p| p.lines().find(|l| !l.trim().is_empty()))
                            .unwrap_or("Subagent")
                            .trim()
                            .to_owned(),
                        model: str_field(item, "model").filter(|m| !m.is_empty()).map(str::to_owned),
                        prompt: prompt.clone(),
                        agent: None,
                    },
                    tool => ToolCall::Unknown {
                        name: agent_tool_label(tool.unwrap_or_default()).to_owned(),
                        input: prompt.map(Value::String),
                    },
                })
            }
            "webSearch" => {
                let action = &item["action"];
                let query = || {
                    let first = action["queries"].as_array().and_then(|q| q.iter().find_map(Value::as_str));
                    [str_field(item, "query"), str_field(action, "query"), first]
                        .into_iter()
                        .flatten()
                        .find(|q| !q.is_empty())
                        .unwrap_or_default()
                        .to_owned()
                };
                let url = str_field(action, "url").filter(|u| !u.is_empty());
                one(match (str_field(action, "type"), url) {
                    (Some("openPage" | "findInPage"), Some(url)) => ToolCall::WebFetch {
                        url: url.to_owned(),
                        prompt: str_field(action, "pattern").map(str::to_owned),
                    },
                    _ => ToolCall::WebSearch { query: query() },
                })
            }
            "imageGeneration" => one(ToolCall::Unknown {
                name: "Generate image".into(),
                input: str_field(item, "revisedPrompt")
                    .filter(|p| !p.is_empty())
                    .map(|prompt| json!({ "prompt": prompt })),
            }),
            "imageView" => one(ToolCall::ReadFile {
                path: str_field(item, "path").unwrap_or_default().to_owned(),
                offset: None,
                limit: None,
            }),
            _ => Vec::new(),
        }
    }
}

fn notice(message: String, key: Option<&str>) -> AgentEvent {
    AgentEvent::Notice {
        message,
        key: key.map(str::to_owned),
    }
}

/// How a turn ended, by its `status`.
pub(super) fn turn_status(turn: &Value) -> DoneStatus {
    match str_field(turn, "status") {
        Some("failed") => DoneStatus::Errored,
        Some("interrupted") => DoneStatus::Interrupted,
        _ => DoneStatus::Completed,
    }
}

fn str_field<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    value.get(key).and_then(Value::as_str)
}

fn present(value: &Value) -> Option<Value> {
    (!value.is_null()).then(|| value.clone())
}

fn agent_tool_label(tool: &str) -> &str {
    match tool {
        "sendInput" | "sendMessage" => "Message agent",
        "resumeAgent" => "Resume agent",
        "wait" => "Wait for agents",
        "closeAgent" => "Close agent",
        "followupTask" => "Follow-up task",
        "interruptAgent" => "Interrupt agent",
        "listAgents" => "List agents",
        other => other,
    }
}

/// Whether a finished item failed, and what it printed.
fn outcome(item: &Value) -> (bool, Option<String>) {
    let status = str_field(item, "status").unwrap_or_default();
    let declined = status == "declined";
    let failed = matches!(status, "failed" | "declined");
    match str_field(item, "type").unwrap_or_default() {
        "commandExecution" => {
            let exit = item["exitCode"].as_i64();
            let output = str_field(item, "aggregatedOutput")
                .filter(|o| !o.is_empty())
                .map(str::to_owned)
                .or_else(|| declined.then(|| "The user declined this command.".to_owned()));
            (failed || exit.is_some_and(|c| c != 0), output)
        }
        "fileChange" => (failed, declined.then(|| "The user declined this change.".to_owned())),
        "mcpToolCall" => {
            if let Some(message) = str_field(&item["error"], "message") {
                return (true, Some(message.to_owned()));
            }
            (failed, content_text(&item["result"]["content"]))
        }
        "dynamicToolCall" => (
            failed || item["success"].as_bool() == Some(false),
            content_text(&item["contentItems"]),
        ),
        "imageGeneration" => {
            let failure = &item["failure"];
            if !failure.is_null() {
                let why = match str_field(failure, "type") {
                    Some("usageLimitExceeded") => "The image generation limit was reached.".to_owned(),
                    Some(other) => format!("Image generation failed ({other})."),
                    None => "Image generation failed.".to_owned(),
                };
                return (true, Some(why));
            }
            (failed, str_field(item, "savedPath").map(str::to_owned))
        }
        "collabAgentToolCall" => (failed || status == "interrupted", None),
        _ => (failed, None),
    }
}

/// The text blocks of an MCP-style content list.
fn content_text(content: &Value) -> Option<String> {
    let texts: Vec<&str> = content.as_array()?.iter().filter_map(|c| str_field(c, "text")).collect();
    (!texts.is_empty()).then(|| texts.join("\n"))
}

/// A command item as a call. A lone read or search the CLI recognized
/// shows as one; else the command, out of its shell wrapper.
pub(super) fn command_call(item: &Value) -> ToolCall {
    let raw = str_field(item, "command").unwrap_or_default();
    let actions = item["commandActions"].as_array().map(Vec::as_slice).unwrap_or_default();
    let shown = match actions {
        [action] => str_field(action, "command")
            .filter(|c| !c.is_empty())
            .map_or_else(|| unwrap_shell(raw), str::to_owned),
        _ => unwrap_shell(raw),
    };
    let exec = || ToolCall::Exec { command: shown.clone(), description: None };
    match actions {
        [action] => match str_field(action, "type") {
            Some("read") => match str_field(action, "path") {
                Some(path) if !path.is_empty() => ToolCall::ReadFile { path: path.to_owned(), offset: None, limit: None },
                _ => exec(),
            },
            Some("search") => match str_field(action, "query") {
                Some(query) if !query.is_empty() => ToolCall::Search {
                    pattern: query.to_owned(),
                    path: str_field(action, "path").map(str::to_owned),
                },
                _ => exec(),
            },
            _ => exec(),
        },
        _ => exec(),
    }
}

/// `"…\pwsh.exe" -Command 'dir'` or `/bin/bash -lc 'ls'` → the script
/// inside; anything else as is.
pub(super) fn unwrap_shell(command: &str) -> String {
    let lower = command.to_ascii_lowercase();
    for flag in [" -command ", " -lc ", " -c "] {
        let Some(at) = lower.find(flag) else {
            continue;
        };
        let shell = lower[..at].trim_end_matches(['"', '\'']).trim_end_matches(".exe");
        if !["pwsh", "powershell", "bash", "zsh", "sh", "cmd"].iter().any(|s| shell.ends_with(s)) {
            continue;
        }
        let script = command[at + flag.len()..].trim();
        for quote in ['\'', '"'] {
            if script.len() >= 2 && script.starts_with(quote) && script.ends_with(quote) {
                let inner = &script[1..script.len() - 1];
                return inner.replace(&format!("{quote}{quote}"), &quote.to_string());
            }
        }
        return script.to_owned();
    }
    command.to_owned()
}

/// One changed file: a new file with its content, an edit with the lines
/// its hunks touch, a deletion as an edit that removes what it held.
fn file_change(change: &Value) -> ToolCall {
    let path = str_field(change, "path").unwrap_or_default().to_owned();
    let diff = str_field(change, "diff").unwrap_or_default();
    let kind = &change["kind"];
    match str_field(kind, "type") {
        Some("add") => ToolCall::WriteFile {
            path,
            content: Some(side(diff, '+')),
        },
        Some("delete") => ToolCall::EditFile {
            path,
            old_string: Some(side(diff, '-')),
            new_string: Some(String::new()),
        },
        _ => {
            let (old, new) = hunks(diff);
            ToolCall::EditFile {
                path: str_field(kind, "move_path").map_or(path, str::to_owned),
                old_string: Some(old),
                new_string: Some(new),
            }
        }
    }
}

/// A whole-file diff's one side: its `sign` lines, or the text itself when
/// it isn't a diff.
fn side(diff: &str, sign: char) -> String {
    if !diff.starts_with("@@") && !diff.starts_with("---") {
        return diff.to_owned();
    }
    let (old, new) = hunks(diff);
    if sign == '+' { new } else { old }
}

/// Before and after of a unified diff's hunks, context in both; hunks
/// separated by an elision line.
fn hunks(diff: &str) -> (String, String) {
    let mut old = Vec::new();
    let mut new = Vec::new();
    let mut hunk = 0;
    for line in diff.lines() {
        if line.starts_with("---") || line.starts_with("+++") || line.starts_with('\\') {
            continue;
        }
        if line.starts_with("@@") {
            hunk += 1;
            if hunk > 1 {
                old.push("…");
                new.push("…");
            }
            continue;
        }
        match line.split_at(line.len().min(1)) {
            ("-", rest) => old.push(rest),
            ("+", rest) => new.push(rest),
            (" ", rest) => {
                old.push(rest);
                new.push(rest);
            }
            _ => {
                old.push(line);
                new.push(line);
            }
        }
    }
    let join = |lines: Vec<&str>| if lines.is_empty() { String::new() } else { lines.join("\n") + "\n" };
    (join(old), join(new))
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn normalizer() -> Normalizer {
        Normalizer::new("T".into())
    }

    #[test]
    fn unwraps_the_shell() {
        assert_eq!(
            unwrap_shell(r#""C:\\Program Files\\PowerShell\\pwsh.exe" -Command 'git --version'"#),
            "git --version"
        );
        assert_eq!(unwrap_shell("/bin/bash -lc 'ls -la'"), "ls -la");
        assert_eq!(unwrap_shell("pwsh -Command 'echo ''hi'''"), "echo 'hi'");
        assert_eq!(unwrap_shell("cargo test"), "cargo test");
    }

    #[test]
    fn separates_text_items_and_skips_repeats() {
        let mut n = normalizer();
        let delta = |item: &str, d: &str| json!({"threadId": "T", "itemId": item, "delta": d});
        let a = n.notification("item/agentMessage/delta", &delta("a", "Hi"));
        let b = n.notification("item/agentMessage/delta", &delta("b", "There"));
        assert_eq!(a, [AgentEvent::TextDelta { text: "Hi".into() }]);
        assert_eq!(b, [AgentEvent::TextDelta { text: "\n\nThere".into() }]);
        let done = |id: &str, text: &str| json!({"threadId": "T", "item": {"type": "agentMessage", "id": id, "text": text}});
        assert!(n.notification("item/completed", &done("b", "There")).is_empty());
        assert_eq!(
            n.notification("item/completed", &done("c", "Whole")),
            [AgentEvent::TextDelta { text: "\n\nWhole".into() }]
        );
    }

    #[test]
    fn plans_are_kept_not_shown() {
        let mut n = normalizer();
        let delta = json!({"threadId": "T", "itemId": "p", "delta": "1. Do"});
        assert!(n.notification("item/plan/delta", &delta).is_empty());
        assert_eq!(n.plan, "1. Do");
        let done = json!({"threadId": "T", "item": {"type": "plan", "id": "p", "text": "1. Do it"}});
        assert!(n.notification("item/completed", &done).is_empty());
        assert_eq!(n.plan, "1. Do it");
        n.start_turn();
        assert!(n.plan.is_empty());
    }

    #[test]
    fn commands_become_calls_with_results() {
        let mut n = normalizer();
        let item = json!({
            "type": "commandExecution", "id": "x1",
            "command": "\"C:\\\\pwsh.exe\" -Command 'Get-Content -LiteralPath a.txt'",
            "status": "inProgress",
            "commandActions": [{"type": "read", "command": "Get-Content -LiteralPath a.txt", "name": "a.txt", "path": "C:\\w\\a.txt"}],
        });
        let started = n.notification("item/started", &json!({"threadId": "T", "item": item}));
        let read = ToolCall::ReadFile { path: "C:\\w\\a.txt".into(), offset: None, limit: None };
        assert_eq!(started, [AgentEvent::ToolCall { id: "x1".into(), call: read.clone() }]);
        assert_eq!(n.call("x1"), Some(&read));

        let mut done = item.clone();
        done["status"] = json!("completed");
        done["exitCode"] = json!(1);
        done["aggregatedOutput"] = json!("boom");
        let events = n.notification("item/completed", &json!({"threadId": "T", "item": done}));
        assert_eq!(
            events,
            [AgentEvent::ToolResult {
                id: "x1".into(),
                is_error: true,
                output: Some("boom".into()),
            }]
        );
    }

    #[test]
    fn file_changes_carry_their_lines() {
        let mut n = normalizer();
        let item = json!({"type": "fileChange", "id": "f", "status": "completed", "changes": [
            {"path": "/w/a.txt", "kind": {"type": "update", "move_path": null}, "diff": "@@ -1 +1 @@\n-hello\n+hello world\n"},
            {"path": "/w/b.txt", "kind": {"type": "add"}, "diff": "bee\n"},
            {"path": "/w/c.txt", "kind": {"type": "delete"}, "diff": "gone\n"},
        ]});
        let events = n.notification("item/completed", &json!({"threadId": "T", "item": item}));
        assert_eq!(
            events[0],
            AgentEvent::ToolCall {
                id: "f:0".into(),
                call: ToolCall::EditFile {
                    path: "/w/a.txt".into(),
                    old_string: Some("hello\n".into()),
                    new_string: Some("hello world\n".into()),
                }
            }
        );
        assert_eq!(
            events[2],
            AgentEvent::ToolCall {
                id: "f:1".into(),
                call: ToolCall::WriteFile {
                    path: "/w/b.txt".into(),
                    content: Some("bee\n".into())
                }
            }
        );
        assert!(matches!(
            &events[4],
            AgentEvent::ToolCall { call: ToolCall::EditFile { old_string: Some(old), new_string: Some(new), .. }, .. }
                if old == "gone\n" && new.is_empty()
        ));
        assert_eq!(n.paths("f"), ["/w/a.txt", "/w/b.txt", "/w/c.txt"]);
        assert!(matches!(n.call("f"), Some(ToolCall::EditFile { .. })));
    }

    #[test]
    fn todo_lists_and_usage() {
        let mut n = normalizer();
        let events = n.notification(
            "turn/plan/updated",
            &json!({"threadId": "T", "turnId": "u", "plan": [
                {"step": "One", "status": "completed"}, {"step": "Two", "status": "inProgress"}
            ]}),
        );
        assert!(matches!(&events[0], AgentEvent::ToolCall { id, call: ToolCall::Todo { items } }
            if id == "plan-u" && items[1].status == TodoStatus::InProgress));
        let usage = n.notification(
            "thread/tokenUsage/updated",
            &json!({"threadId": "T", "turnId": "u", "tokenUsage": {"last": {"totalTokens": 120}, "total": {}, "modelContextWindow": 1000}}),
        );
        assert_eq!(
            usage,
            [AgentEvent::ContextUsage {
                tokens: Some(120),
                window: Some(1000),
                breakdown: None,
            }]
        );
    }

    #[test]
    fn subagent_threads_are_wrapped() {
        let mut n = normalizer();
        let spawn = json!({"threadId": "T", "item": {
            "type": "collabAgentToolCall", "id": "s", "tool": "spawnAgent", "status": "inProgress",
            "senderThreadId": "T", "receiverThreadIds": ["C"], "prompt": "Look around\nmore", "model": null
        }});
        let events = n.notification("item/started", &spawn);
        assert!(matches!(&events[0], AgentEvent::ToolCall { call: ToolCall::Subagent { description, .. }, .. }
            if description == "Look around"));
        let child = n.notification("item/agentMessage/delta", &json!({"threadId": "C", "itemId": "m", "delta": "hi"}));
        assert_eq!(
            child,
            [AgentEvent::Subagent {
                parent_tool_id: "s".into(),
                event: Box::new(AgentEvent::TextDelta { text: "hi".into() })
            }]
        );
        let done = n.notification("turn/completed", &json!({"threadId": "C", "turn": {"status": "completed"}}));
        assert!(matches!(&done[0], AgentEvent::Subagent { event, .. } if matches!(**event, AgentEvent::Done { .. })));
        assert!(
            n.notification("item/agentMessage/delta", &json!({"threadId": "Z", "itemId": "m", "delta": "x"}))
                .is_empty()
        );
    }

    fn under(event: &AgentEvent) -> (&str, &AgentEvent) {
        match event {
            AgentEvent::Subagent { parent_tool_id, event } => (parent_tool_id, event),
            other => panic!("not a subagent's: {other:?}"),
        }
    }

    #[test]
    fn v2_subagents_nest_and_end_with_their_turns() {
        let mut n = normalizer();
        let activity = |thread: &str, id: &str, child: &str, path: &str| {
            json!({"threadId": thread, "item": {"type": "subAgentActivity", "id": id, "kind": "started",
                "agentThreadId": child, "agentPath": path}})
        };
        let events = n.notification("item/started", &activity("T", "s1", "C1", "/root/chain_level_1"));
        assert!(matches!(&events[..], [AgentEvent::ToolCall { id, call: ToolCall::Subagent { description, .. } }]
            if id == "s1" && description == "chain level 1"));
        // Its completion, right after, ends the call; the child runs on.
        assert_eq!(
            n.notification("item/completed", &activity("T", "s1", "C1", "/root/chain_level_1")),
            [AgentEvent::ToolResult { id: "s1".into(), is_error: false, output: None }]
        );

        // The child spawns one of its own.
        let nested = n.notification("item/started", &activity("C1", "s2", "C2", "/root/chain_level_1/hi"));
        let (parent, event) = under(&nested[0]);
        assert_eq!(parent, "s1");
        assert!(matches!(event, AgentEvent::ToolCall { id, .. } if id == "s2"));
        let text = n.notification("item/agentMessage/delta", &json!({"threadId": "C2", "itemId": "m", "delta": "Hello"}));
        assert_eq!(under(&text[0]).0, "s2");

        n.notification("turn/started", &json!({"threadId": "C2", "turn": {"id": "u2"}}));
        assert_eq!(n.child_turns(), [("C2".to_owned(), "u2".to_owned())]);
        let done = n.notification(
            "turn/completed",
            &json!({"threadId": "C2", "turn": {"id": "u2", "status": "failed", "error": {"message": "boom"}}}),
        );
        assert_eq!(done.len(), 2);
        assert!(matches!(under(&done[0]).1, AgentEvent::Error { message } if message == "boom"));
        assert!(matches!(under(&done[1]).1, AgentEvent::Done { status: DoneStatus::Errored }));
        assert!(n.child_turns().is_empty());
    }

    #[test]
    fn a_retried_final_answer_shows_once() {
        let mut n = normalizer();
        let item = |id: &str, text: &str| {
            json!({"threadId": "T", "item": {"type": "agentMessage", "id": id, "text": text, "phase": "final_answer"}})
        };
        let delta = |id: &str, d: &str| json!({"threadId": "T", "itemId": id, "delta": d});
        n.notification("item/started", &item("a", ""));
        assert_eq!(n.notification("item/agentMessage/delta", &delta("a", "Done.")).len(), 1);
        assert!(n.notification("item/completed", &item("a", "Done.")).is_empty());
        // The stream dropped and Codex retried: the same answer again.
        n.notification("item/started", &item("b", ""));
        assert!(n.notification("item/agentMessage/delta", &delta("b", "Done.")).is_empty());
        assert!(n.notification("item/completed", &item("b", "Done.")).is_empty());
        // A different one is shown whole.
        n.notification("item/started", &item("c", ""));
        assert!(n.notification("item/agentMessage/delta", &delta("c", "More")).is_empty());
        assert_eq!(
            n.notification("item/completed", &item("c", "More.")),
            [AgentEvent::TextDelta { text: "\n\nMore.".into() }]
        );
    }

    #[test]
    fn output_streams_and_retries_and_failed_servers_are_told() {
        let mut n = normalizer();
        let out = n.notification(
            "item/commandExecution/outputDelta",
            &json!({"threadId": "T", "turnId": "u", "itemId": "x", "delta": "Compiling\n"}),
        );
        assert_eq!(out, [AgentEvent::ToolOutput { id: "x".into(), text: "Compiling\n".into() }]);

        let retry = n.notification(
            "error",
            &json!({"threadId": "T", "turnId": "u", "willRetry": true,
                    "error": {"message": "Reconnecting... 2/5", "codexErrorInfo": "responseStreamDisconnected"}}),
        );
        assert_eq!(retry, [AgentEvent::Notice { message: "Reconnecting... 2/5".into(), key: Some("retry".into()) }]);
        assert_eq!(n.last_error, None);
        n.notification(
            "error",
            &json!({"threadId": "T", "turnId": "u", "willRetry": false,
                    "error": {"message": "Gave up", "additionalDetails": "stream closed"}}),
        );
        assert_eq!(n.last_error.as_deref(), Some("Gave up\nstream closed"));

        let failed = json!({"threadId": "T", "name": "vespcode", "status": "failed", "error": "spawn ENOENT"});
        let told = n.notification("mcpServer/startupStatus/updated", &failed);
        assert!(matches!(&told[..], [AgentEvent::Notice { message, .. }] if message.contains("vespcode") && message.contains("ENOENT")));
        // Once per server.
        assert!(n.notification("mcpServer/startupStatus/updated", &failed).is_empty());
        let ready = json!({"threadId": "T", "name": "docs", "status": "ready"});
        assert!(n.notification("mcpServer/startupStatus/updated", &ready).is_empty());
    }

    #[test]
    fn running_commands_are_tracked_and_images_generated() {
        let mut n = normalizer();
        let cmd = |status: &str| {
            json!({"threadId": "T", "item": {"type": "commandExecution", "id": "x", "command": "sleep 100",
                "processId": "p1", "status": status, "commandActions": []}})
        };
        n.notification("item/started", &cmd("inProgress"));
        assert_eq!(n.running_processes(), [("T".to_owned(), "p1".to_owned())]);
        n.notification("item/completed", &cmd("completed"));
        assert!(n.running_processes().is_empty());

        let image = json!({"threadId": "T", "item": {"type": "imageGeneration", "id": "i", "status": "completed",
            "revisedPrompt": "a fox", "savedPath": "/w/fox.png"}});
        let events = n.notification("item/completed", &image);
        assert!(matches!(&events[0], AgentEvent::ToolCall { call: ToolCall::Unknown { name, .. }, .. } if name == "Generate image"));
        assert_eq!(
            events[1],
            AgentEvent::ToolResult { id: "i".into(), is_error: false, output: Some("/w/fox.png".into()) }
        );
    }
}
