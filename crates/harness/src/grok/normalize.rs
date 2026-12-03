//! `session/update` notifications as [`AgentEvent`]s: message and thought
//! chunks as text and reasoning, tool calls by grok's own tool names and
//! input fields, `todo_write` (and ACP's `plan`) as the turn's todo list,
//! `available_commands_update` as the session's commands and skills.

use std::collections::{HashMap, HashSet};

use serde_json::Value;
use vespcode_proto::{AgentEvent, CommandKind, SlashCommand, TodoItem, TodoStatus, ToolCall};

/// How much of a tool's output is kept.
const OUTPUT_LIMIT: usize = 16 * 1024;

/// Calls whose question or plan an input request already shows.
const ASKING_TOOLS: &[&str] = &["ask_user_question", "exit_plan_mode"];

/// grok's built-in tools; others come from MCP servers.
const NAMESPACE: &str = "grok_build";

/// Follows one session's updates across turns.
#[derive(Default)]
pub(super) struct Normalizer {
    /// Each tool call's last decoded form, by id.
    calls: HashMap<String, ToolCall>,
    /// Each call's tool, as its first report named it.
    tools: HashMap<String, Tool>,
    /// Calls that already reported their result, or show nothing.
    finished: HashSet<String>,
    /// Counts todo lists, so each turn's is its own call.
    plans: u64,
    plan_open: bool,
    /// The turn's todo list, by item id, for `todo_write`'s merges.
    todos: Vec<(String, TodoItem)>,
}

/// A call's tool: grok's name for it, its kind and where it's from.
#[derive(Debug, Clone, Default)]
struct Tool {
    name: String,
    kind: String,
    namespace: String,
}

impl Normalizer {
    pub(super) fn start_turn(&mut self) {
        self.plan_open = false;
        self.todos.clear();
    }

    /// The call `id` as last decoded.
    pub(super) fn call(&self, id: &str) -> Option<&ToolCall> {
        self.calls.get(id)
    }

    /// One `session/update`'s `update`.
    pub(super) fn update(&mut self, update: &Value) -> Vec<AgentEvent> {
        match update["sessionUpdate"].as_str().unwrap_or_default() {
            "agent_message_chunk" => text(&update["content"])
                .map(|text| AgentEvent::TextDelta { text })
                .into_iter()
                .collect(),
            "agent_thought_chunk" => text(&update["content"])
                .map(|text| AgentEvent::ReasoningDelta { text })
                .into_iter()
                .collect(),
            "tool_call" | "tool_call_update" => self.tool_call(update),
            "plan" => {
                let items = list(&update["entries"])
                    .iter()
                    .filter_map(|entry| todo_item(entry, &["content"]))
                    .collect();
                self.todo(items)
            }
            "usage_update" => vec![AgentEvent::ContextUsage {
                tokens: update["used"].as_u64(),
                window: update["size"].as_u64().filter(|s| *s > 0),
                breakdown: None,
            }],
            "available_commands_update" => vec![AgentEvent::AvailableCommands {
                commands: commands(&update["availableCommands"]),
            }],
            _ => Vec::new(),
        }
    }

    /// The call's tool, as first reported; later reports may leave it out.
    fn tool(&mut self, id: &str, update: &Value) -> Tool {
        let meta = &update["_meta"]["x.ai/tool"];
        let named = meta["name"].as_str().or_else(|| update["title"].as_str().filter(|_| update["sessionUpdate"] == "tool_call"));
        let tool = self.tools.entry(id.to_owned()).or_default();
        if let Some(name) = named.filter(|n| !n.is_empty() && tool.name.is_empty()) {
            name.clone_into(&mut tool.name);
        }
        if let Some(kind) = meta["kind"].as_str().or_else(|| update["kind"].as_str()).filter(|k| !k.is_empty()) {
            kind.clone_into(&mut tool.kind);
        }
        if let Some(namespace) = meta["namespace"].as_str().filter(|n| !n.is_empty()) {
            namespace.clone_into(&mut tool.namespace);
        }
        tool.clone()
    }

    fn tool_call(&mut self, update: &Value) -> Vec<AgentEvent> {
        let Some(id) = update["toolCallId"].as_str().filter(|i| !i.is_empty()) else {
            return Vec::new();
        };
        let tool = self.tool(id, update);
        if ASKING_TOOLS.contains(&tool.name.as_str()) {
            return Vec::new();
        }
        let status = update["status"].as_str().unwrap_or_default();

        // The main agent's list is the turn's todo list; each report of the
        // call carries the same input, which merges the same way again.
        if tool.name == "todo_write" {
            return input(update).map(|input| self.todo_write(input)).unwrap_or_default();
        }

        let call = decode(&tool, update, self.calls.get(id));
        let mut events = Vec::new();
        if self.calls.get(id) != Some(&call) && !self.finished.contains(id) {
            self.calls.insert(id.to_owned(), call.clone());
            events.push(AgentEvent::ToolCall { id: id.to_owned(), call });
        }
        if matches!(status, "completed" | "failed") && self.finished.insert(id.to_owned()) {
            events.push(AgentEvent::ToolResult {
                id: id.to_owned(),
                is_error: status == "failed",
                output: output(update),
            });
        }
        events
    }

    /// `todo_write`'s `todos`, merged into the turn's list when it says so.
    fn todo_write(&mut self, input: &Value) -> Vec<AgentEvent> {
        let merge = input["merge"].as_bool() == Some(true);
        if !merge {
            self.todos.clear();
        }
        for (n, entry) in list(&input["todos"]).iter().enumerate() {
            let id = entry["id"].as_str().map_or_else(|| format!("#{n}"), str::to_owned);
            let at = self.todos.iter().position(|(i, _)| *i == id);
            match (todo_item(entry, &["content", "title", "text"]), at) {
                (Some(item), Some(at)) => self.todos[at].1 = item,
                (Some(item), None) => self.todos.push((id, item)),
                // A merge may only move an item along.
                (None, Some(at)) => {
                    if let Some(status) = entry["status"].as_str() {
                        self.todos[at].1.status = TodoStatus::parse(status);
                    }
                }
                (None, None) => {}
            }
        }
        let items = self.todos.iter().map(|(_, item)| item.clone()).collect();
        self.todo(items)
    }

    /// The turn's todo list, as it stands now.
    fn todo(&mut self, items: Vec<TodoItem>) -> Vec<AgentEvent> {
        if !self.plan_open {
            self.plans += 1;
            self.plan_open = true;
        }
        vec![AgentEvent::ToolCall {
            id: format!("grok-plan-{}", self.plans),
            call: ToolCall::Todo { items },
        }]
    }
}

fn list(value: &Value) -> &[Value] {
    value.as_array().map(Vec::as_slice).unwrap_or_default()
}

/// A todo entry, its text under the first of `keys`.
fn todo_item(entry: &Value, keys: &[&str]) -> Option<TodoItem> {
    let text = field(entry, keys)?;
    Some(TodoItem {
        text,
        status: TodoStatus::parse(entry["status"].as_str().unwrap_or_default()),
    })
}

/// A content block's text.
fn text(content: &Value) -> Option<String> {
    (content["type"].as_str() == Some("text"))
        .then(|| content["text"].as_str())
        .flatten()
        .filter(|t| !t.is_empty())
        .map(str::to_owned)
}

/// The first of `keys` in `input` that holds a non-empty string.
fn field(input: &Value, keys: &[&str]) -> Option<String> {
    keys.iter()
        .find_map(|key| input[*key].as_str().map(str::trim).filter(|s| !s.is_empty()))
        .map(str::to_owned)
}

/// The first of `keys` in `input` that holds a string, empty or not.
fn raw_field<'a>(input: &'a Value, keys: &[&str]) -> Option<&'a str> {
    keys.iter().find_map(|key| input[*key].as_str())
}

fn number(input: &Value, key: &str) -> Option<u32> {
    input[key].as_u64().and_then(|n| u32::try_from(n).ok())
}

/// A tool call's input, when it has one.
fn input(update: &Value) -> Option<&Value> {
    match &update["rawInput"] {
        Value::Object(map) if !map.is_empty() => Some(&update["rawInput"]),
        _ => None,
    }
}

const PATH_KEYS: &[&str] = &["file_path", "target_file", "path", "filePath"];

/// The call's file, from its input or its locations.
fn path(update: &Value, input: &Value) -> Option<String> {
    field(input, PATH_KEYS).or_else(|| {
        list(&update["locations"])
            .first()
            .and_then(|l| l["path"].as_str())
            .map(str::to_owned)
    })
}

/// The tool call as the transcript renders it. An update may leave out what
/// the first report said, so the earlier decoding fills it in.
fn decode(tool: &Tool, update: &Value, earlier: Option<&ToolCall>) -> ToolCall {
    let Some(input) = input(update) else {
        return earlier.cloned().unwrap_or_else(|| ToolCall::Unknown {
            name: if tool.name.is_empty() { "tool".into() } else { tool.name.clone() },
            input: None,
        });
    };
    let name = if tool.name.is_empty() { "tool".to_owned() } else { tool.name.clone() };
    let unknown = || ToolCall::Unknown {
        name: name.clone(),
        input: Some(input.clone()),
    };
    let diff = list(&update["content"]).iter().find(|c| c["type"].as_str() == Some("diff"));
    match (name.as_str(), tool.kind.as_str()) {
        ("run_terminal_command" | "monitor", _) | (_, "execute") => match field(input, &["command", "cmd"]) {
            Some(command) => ToolCall::Exec {
                command,
                description: field(input, &["description"]),
            },
            None => unknown(),
        },
        ("read_file", _) | (_, "read") => match path(update, input) {
            Some(path) => ToolCall::ReadFile {
                path,
                offset: number(input, "offset"),
                limit: number(input, "limit"),
            },
            None => unknown(),
        },
        ("write", _) => match path(update, input) {
            Some(path) => ToolCall::WriteFile {
                path,
                content: raw_field(input, &["content"]).map(str::to_owned),
            },
            None => unknown(),
        },
        ("search_replace", _) | (_, "edit" | "delete" | "move") => {
            let Some(path) = path(update, input) else {
                return unknown();
            };
            let old = raw_field(input, &["old_string"]).or_else(|| diff.and_then(|d| d["oldText"].as_str()));
            let new = raw_field(input, &["new_string", "content"]).or_else(|| diff.and_then(|d| d["newText"].as_str()));
            // Replacing nothing writes a new file.
            if old.is_none_or(str::is_empty) {
                return ToolCall::WriteFile {
                    path,
                    content: new.map(str::to_owned),
                };
            }
            ToolCall::EditFile {
                path,
                old_string: old.map(str::to_owned),
                new_string: new.map(str::to_owned),
            }
        }
        ("list_dir", _) => match field(input, &["target_directory", "path"]) {
            Some(dir) => ToolCall::Glob { pattern: dir },
            None => unknown(),
        },
        ("grep", _) | (_, "search") => match field(input, &["pattern", "query"]) {
            Some(pattern) => ToolCall::Search {
                pattern,
                path: field(input, &["path", "glob"]),
            },
            None => unknown(),
        },
        ("web_search" | "x_keyword_search" | "x_semantic_search", _) => match field(input, &["query"]) {
            Some(query) => ToolCall::WebSearch { query },
            None => unknown(),
        },
        ("web_fetch", _) | (_, "fetch") => match field(input, &["url"]) {
            Some(url) => ToolCall::WebFetch { url, prompt: None },
            None => unknown(),
        },
        ("spawn_subagent", _) => ToolCall::Subagent {
            description: field(input, &["description"]).unwrap_or_else(|| "Subagent".into()),
            model: field(input, &["model"]),
            prompt: field(input, &["prompt"]),
            agent: field(input, &["agent", "agent_type", "subagent_type"]),
        },
        // A tool found with `search_tool`, called by name (`server__tool`).
        ("use_tool", _) => match field(input, &["tool_name"]) {
            Some(full) => {
                let (server, tool) = full.split_once("__").unwrap_or(("", full.as_str()));
                ToolCall::Mcp {
                    server: server.to_owned(),
                    tool: tool.to_owned(),
                    input: Some(input["tool_input"].clone()).filter(|i| !i.is_null()),
                }
            }
            None => unknown(),
        },
        _ if !tool.namespace.is_empty() && tool.namespace != NAMESPACE => ToolCall::Mcp {
            server: tool.namespace.clone(),
            tool: name.clone(),
            input: Some(input.clone()),
        },
        // An MCP tool called directly, by its full name.
        (full, _) if full.contains("__") => {
            let (server, tool) = full.trim_start_matches("mcp__").split_once("__").unwrap_or(("", full));
            ToolCall::Mcp {
                server: server.to_owned(),
                tool: tool.to_owned(),
                input: Some(input.clone()),
            }
        }
        _ => unknown(),
    }
}

/// What the call printed: its text content, else its raw output's text.
fn output(update: &Value) -> Option<String> {
    let mut out = String::new();
    for block in list(&update["content"]) {
        let text = match block["type"].as_str() {
            Some("content") => block["content"]["text"].as_str(),
            Some("text") => block["text"].as_str(),
            _ => None,
        };
        if let Some(text) = text {
            if !out.is_empty() {
                out.push('\n');
            }
            out.push_str(text);
        }
    }
    if out.trim().is_empty() {
        out = match &update["rawOutput"] {
            Value::String(s) => s.clone(),
            Value::Object(map) if !map.is_empty() => {
                field(&update["rawOutput"], &["output_for_prompt", "error", "message"]).unwrap_or_default()
            }
            _ => String::new(),
        };
    }
    let out = out.trim();
    if out.is_empty() {
        return None;
    }
    if out.len() <= OUTPUT_LIMIT {
        return Some(out.to_owned());
    }
    let mut cut = out.len() - OUTPUT_LIMIT;
    while !out.is_char_boundary(cut) {
        cut += 1;
    }
    Some(format!("[Earlier output truncated]\n{}", &out[cut..]))
}

/// `available_commands_update`'s list: entries with a `SKILL.md` behind
/// them are skills.
fn commands(list_value: &Value) -> Vec<SlashCommand> {
    list(list_value)
        .iter()
        .filter_map(|c| {
            let name = c["name"].as_str()?.trim().trim_start_matches('/');
            let skill = c["_meta"]["path"].as_str().is_some_and(|p| p.ends_with("SKILL.md"));
            (!name.is_empty()).then(|| SlashCommand {
                name: name.to_owned(),
                description: c["description"].as_str().unwrap_or_default().trim().to_owned(),
                input_hint: c["input"]["hint"]
                    .as_str()
                    .map(str::trim)
                    .filter(|h| !h.is_empty())
                    .map(str::to_owned),
                kind: if skill { CommandKind::Skill } else { CommandKind::Command },
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn meta(name: &str, kind: &str) -> Value {
        json!({ "x.ai/tool": { "version": 1, "name": name, "kind": kind, "namespace": "grok_build", "label": name } })
    }

    #[test]
    fn chunks_become_text_and_reasoning() {
        let mut n = Normalizer::default();
        let text = json!({ "sessionUpdate": "agent_message_chunk", "content": { "type": "text", "text": "ok" } });
        assert_eq!(n.update(&text), [AgentEvent::TextDelta { text: "ok".into() }]);
        let thought = json!({ "sessionUpdate": "agent_thought_chunk", "content": { "type": "text", "text": "hm" } });
        assert_eq!(n.update(&thought), [AgentEvent::ReasoningDelta { text: "hm".into() }]);
    }

    /// As grok 1.0.100 reports a new file: the call, then its details, then
    /// its end.
    #[test]
    fn a_new_file_is_a_write_that_finishes_once() {
        let mut n = Normalizer::default();
        let id = "call-d4-0";
        let first = json!({ "sessionUpdate": "tool_call", "toolCallId": id, "title": "search_replace",
            "rawInput": { "file_path": "C:\\w/hello.txt", "new_string": "hi", "old_string": "" },
            "_meta": meta("search_replace", "edit") });
        let write = ToolCall::WriteFile { path: "C:\\w/hello.txt".into(), content: Some("hi".into()) };
        assert_eq!(n.update(&first), [AgentEvent::ToolCall { id: id.into(), call: write.clone() }]);
        let detail = json!({ "sessionUpdate": "tool_call_update", "toolCallId": id, "kind": "edit",
            "title": "Edit `C:\\w/hello.txt`",
            "content": [{ "type": "diff", "path": "C:\\w/hello.txt", "oldText": "", "newText": "hi" }],
            "rawInput": { "variant": "SearchReplace", "file_path": "C:\\w/hello.txt", "old_string": "", "new_string": "hi", "replace_all": false },
            "_meta": meta("search_replace", "edit") });
        assert!(n.update(&detail).is_empty(), "the same call again reports nothing");
        let done = json!({ "sessionUpdate": "tool_call_update", "toolCallId": id, "status": "completed",
            "content": [{ "type": "diff", "path": "C:\\w\\hello.txt", "oldText": "", "newText": "hi" }],
            "rawOutput": { "type": "SearchReplace" } });
        assert_eq!(n.update(&done), [AgentEvent::ToolResult { id: id.into(), is_error: false, output: None }]);
        assert!(n.update(&done).is_empty());
    }

    #[test]
    fn edits_commands_and_reads_decode() {
        let mut n = Normalizer::default();
        let edit = json!({ "sessionUpdate": "tool_call", "toolCallId": "e", "title": "search_replace",
            "rawInput": { "file_path": "/w/a.txt", "old_string": "hi", "new_string": "bye" },
            "_meta": meta("search_replace", "edit") });
        assert_eq!(
            n.update(&edit)[0],
            AgentEvent::ToolCall {
                id: "e".into(),
                call: ToolCall::EditFile { path: "/w/a.txt".into(), old_string: Some("hi".into()), new_string: Some("bye".into()) }
            }
        );

        let exec = json!({ "sessionUpdate": "tool_call", "toolCallId": "x", "title": "run_terminal_command",
            "rawInput": { "command": "echo done", "description": "Echo done to shell" },
            "_meta": meta("run_terminal_command", "execute") });
        assert_eq!(
            n.update(&exec)[0],
            AgentEvent::ToolCall {
                id: "x".into(),
                call: ToolCall::Exec { command: "echo done".into(), description: Some("Echo done to shell".into()) }
            }
        );
        let running = json!({ "sessionUpdate": "tool_call_update", "toolCallId": "x", "status": "in_progress",
            "content": [{ "type": "content", "content": { "type": "text", "text": "done" } }] });
        assert!(n.update(&running).is_empty(), "output only counts once it's done");
        let done = json!({ "sessionUpdate": "tool_call_update", "toolCallId": "x", "status": "completed",
            "content": [{ "type": "content", "content": { "type": "text", "text": "done\r\n" } }],
            "rawOutput": { "type": "Bash", "output_for_prompt": "exit: 0\ndone\n", "exit_code": 0 } });
        assert_eq!(n.update(&done), [AgentEvent::ToolResult { id: "x".into(), is_error: false, output: Some("done".into()) }]);

        let read = json!({ "sessionUpdate": "tool_call", "toolCallId": "r", "title": "read_file",
            "rawInput": { "target_file": "/w/a.txt", "offset": 10, "limit": 5 }, "_meta": meta("read_file", "read") });
        assert_eq!(
            n.update(&read)[0],
            AgentEvent::ToolCall { id: "r".into(), call: ToolCall::ReadFile { path: "/w/a.txt".into(), offset: Some(10), limit: Some(5) } }
        );
    }

    #[test]
    fn questions_and_plans_show_only_as_requests() {
        let mut n = Normalizer::default();
        let ask = json!({ "sessionUpdate": "tool_call", "toolCallId": "q", "title": "ask_user_question",
            "rawInput": { "questions": [] }, "_meta": meta("ask_user_question", "other") });
        assert!(n.update(&ask).is_empty());
        let done = json!({ "sessionUpdate": "tool_call_update", "toolCallId": "q", "status": "completed" });
        assert!(n.update(&done).is_empty());
    }

    #[test]
    fn todo_writes_merge_into_one_list_per_turn() {
        let mut n = Normalizer::default();
        let write = |id: &str, input: Value| {
            json!({ "sessionUpdate": "tool_call", "toolCallId": id, "title": "todo_write", "rawInput": input,
                    "_meta": meta("todo_write", "other") })
        };
        let first = n.update(&write("t1", json!({ "todos": [
            { "id": "1", "content": "Read", "status": "in_progress" },
            { "id": "2", "content": "Write", "status": "pending" } ] })));
        let AgentEvent::ToolCall { id, call: ToolCall::Todo { items } } = &first[0] else { panic!() };
        assert_eq!(id, "grok-plan-1");
        assert_eq!(items.len(), 2);
        let merged = n.update(&write("t2", json!({ "merge": true, "todos": [{ "id": "1", "status": "completed" }] })));
        let AgentEvent::ToolCall { id, call: ToolCall::Todo { items } } = &merged[0] else { panic!() };
        assert_eq!(id, "grok-plan-1");
        assert_eq!(items[0].status, TodoStatus::Completed);
        assert_eq!(items[1].text, "Write");
        n.start_turn();
        let next = n.update(&write("t3", json!({ "todos": [{ "id": "1", "content": "Again", "status": "pending" }] })));
        let AgentEvent::ToolCall { id, .. } = &next[0] else { panic!() };
        assert_eq!(id, "grok-plan-2");
    }

    #[test]
    fn mcp_tools_name_their_server() {
        let mut n = Normalizer::default();
        let call = json!({ "sessionUpdate": "tool_call", "toolCallId": "m", "title": "use_tool",
            "rawInput": { "tool_name": "vespcode__show_image", "tool_input": { "path": "a.png" } },
            "_meta": meta("use_tool", "other") });
        assert_eq!(
            n.update(&call)[0],
            AgentEvent::ToolCall {
                id: "m".into(),
                call: ToolCall::Mcp { server: "vespcode".into(), tool: "show_image".into(), input: Some(json!({ "path": "a.png" })) }
            }
        );
    }

    #[test]
    fn skills_are_the_commands_with_a_skill_file() {
        let listed = commands(&json!([
            { "name": "compact", "description": "Compress conversation history", "input": null },
            { "name": "goal", "description": "Set a goal", "input": { "hint": "<objective>" } },
            { "name": "code-review", "description": "Review.", "_meta": { "scope": "bundled", "path": "C:\\g\\code-review\\SKILL.md" } }
        ]));
        assert_eq!(listed[0].kind, CommandKind::Command);
        assert_eq!(listed[1].input_hint.as_deref(), Some("<objective>"));
        assert_eq!(listed[2].kind, CommandKind::Skill);
    }
}
