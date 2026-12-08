//! One run: a `grok agent stdio` holding one ACP session, a prompt at a time.

use std::collections::{HashMap, VecDeque};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{Map, Value, json};
use tokio::process::Child;
use tokio::sync::mpsc;
use tokio::time::Instant;
use vespcode_proto::{
    AccessMode, AgentEvent, ApprovalDecision, DoneStatus, InputRequest, InputResponse, ReasoningLevel, RunRequest,
    SlashCommand, UserInputOption, UserInputQuestion,
};

use super::acp::{self, Client, Incoming, Server};
use super::normalize::Normalizer;
use crate::acp::{SetOption, cancelled, choose, config_option, mcp_servers};
use crate::cli::{StderrTail, sleep_until};
use crate::jsonrpc::request_key;
use crate::models::closest_level;
use crate::{Gone, Run, RunCommand, RunHandle, attachments, cli};

/// How long an interrupted turn may take to report its end before the run
/// reports it interrupted anyway.
const INTERRUPT_SETTLE: Duration = Duration::from_secs(5);
/// How long the agent gets to save its conversation after stdin closes.
const EXIT_GRACE: Duration = Duration::from_secs(10);
/// What a dismissed question or plan tells the agent.
const DISMISSED: &str = "The user dismissed this without answering.";

/// Each folder's commands and skills, as the last session there listed them.
pub(super) type CommandCache = Arc<Mutex<HashMap<String, Vec<SlashCommand>>>>;

/// What the session was started for.
pub(super) struct Launch {
    pub exe: PathBuf,
    pub request: RunRequest,
    /// A text run: text instructions, nothing allowed.
    pub text: bool,
    pub commands: CommandCache,
}

pub(super) fn start(launch: Launch) -> Run {
    let (events_tx, events) = mpsc::channel(256);
    let (handle, commands) = RunHandle::new();
    tokio::spawn(async move {
        let cwd = cli::working_dir(&launch.request.cwd);
        let opened = match acp::start(&launch.exe, cwd.as_deref()).await {
            Ok((server, info)) => Session::open(server, &info, &launch, cwd, events_tx.clone()).await,
            Err(e) => Err(e.to_string()),
        };
        match opened {
            Ok(session) => {
                let RunRequest { prompt, attachments, .. } = launch.request;
                session.run(Prompt { text: prompt, files: attachments }, commands).await;
            }
            Err(message) => {
                let _ = events_tx.send(AgentEvent::Error { message }).await;
                let _ = events_tx.send(AgentEvent::Done { status: DoneStatus::Errored }).await;
            }
        }
    });
    Run { events, handle }
}

struct Prompt {
    text: String,
    files: Vec<String>,
}

/// What waits on the user, keyed by the request id the UI answers.
enum Pending {
    /// A tool call to allow or not: answered with one of its `options`.
    Approval { rpc_id: Value, options: Vec<Value> },
    /// `ask_user_question`: its questions' texts by the ids the UI answers,
    /// and whether each takes several answers.
    Questions {
        rpc_id: Value,
        questions: Vec<(String, String, bool)>,
    },
    /// `exit_plan_mode`: implement the plan, or keep planning.
    Plan { rpc_id: Value },
}

/// `session/prompt`'s answer for prompt `seq`.
struct Prompted {
    seq: u64,
    result: Result<Value, String>,
}

/// grok's mode for plan mode: its `plan`, else `default`, which asks before
/// edits and commands (what's asked is answered here by the access mode).
fn mode_for(plan: bool, text: bool) -> &'static str {
    if plan && !text { "plan" } else { "default" }
}

/// Whether an error opening a session means grok isn't signed in.
fn signed_out(error: &str) -> bool {
    let error = error.to_ascii_lowercase();
    ["auth", "sign in", "log in", "login", "unauthorized"]
        .iter()
        .any(|word| error.contains(word))
}

struct Session {
    client: Client,
    child: Child,
    incoming: mpsc::Receiver<Incoming>,
    stderr: StderrTail,
    events: mpsc::Sender<AgentEvent>,
    normalizer: Normalizer,
    session_id: String,
    /// The folder as requested: the commands cache's key.
    folder: String,
    commands_cache: CommandCache,
    access: AccessMode,
    plan: bool,
    text: bool,
    /// The session's ACP mode now.
    mode: String,
    /// The model the session runs, for its context window.
    model: Option<String>,
    /// `initialize`'s `_meta.modelState`: each model's context window.
    model_state: Value,
    /// Told as the first turn starts: the old session couldn't be resumed.
    resume_note: Option<String>,
    /// The prompt in flight, by its number.
    turn: Option<u64>,
    prompts: u64,
    queue: VecDeque<Prompt>,
    pending: HashMap<String, Pending>,
    interrupt_deadline: Option<Instant>,
    replies: mpsc::UnboundedSender<Prompted>,
    replies_rx: mpsc::UnboundedReceiver<Prompted>,
    closing: bool,
}

impl Session {
    /// `info` is `initialize`'s answer.
    async fn open(
        server: Server,
        info: &Value,
        launch: &Launch,
        cwd: Option<PathBuf>,
        events: mpsc::Sender<AgentEvent>,
    ) -> Result<Self, String> {
        let request = &launch.request;
        let Server {
            mut child,
            client,
            incoming,
            stderr,
        } = server;
        let cwd = cwd.map_or_else(String::new, |c| c.to_string_lossy().into_owned());
        let mcp = mcp_servers(request.mcp.as_ref().filter(|_| !launch.text));
        // What may run unasked is decided here, per call.
        let mut meta = json!({ "yoloMode": false });
        if launch.text {
            meta["systemPromptOverride"] = crate::TEXT_INSTRUCTIONS.into();
        }

        let mut resume_note = None;
        let resumed = match request.resume.as_deref().filter(|r| !r.is_empty() && !launch.text) {
            Some(id) => {
                let params = json!({ "sessionId": id, "cwd": cwd, "mcpServers": mcp, "_meta": meta });
                match client.request("session/resume", params).await {
                    Ok(result) => Some((id.to_owned(), result)),
                    Err(e) => {
                        resume_note = Some(format!(
                            "Couldn't resume the earlier Grok session ({e}); this continues in a new one."
                        ));
                        None
                    }
                }
            }
            None => None,
        };
        let opened = match resumed {
            Some(resumed) => Ok(resumed),
            None => {
                let params = json!({ "cwd": cwd, "mcpServers": mcp, "_meta": meta });
                client.request("session/new", params).await.and_then(|result| {
                    match result["sessionId"].as_str().filter(|s| !s.is_empty()) {
                        Some(id) => Ok((id.to_owned(), result)),
                        None => Err("no session id".to_owned()),
                    }
                })
            }
        };
        let (session_id, result) = match opened {
            Ok(opened) => opened,
            Err(e) => {
                let message = if signed_out(&e) {
                    format!("Grok isn't signed in ({e}). Sign in under Settings › Providers › Grok.")
                } else {
                    stderr.under(format!("Grok couldn't start a session: {e}"))
                };
                drop(client);
                tokio::spawn(async move { retire(&mut child).await });
                return Err(message);
            }
        };

        // The model, then its effort: a model's efforts are its own.
        let mut options = result["configOptions"].clone();
        let set = SetOption {
            client: &client,
            session_id: &session_id,
        };
        if let Some(model) = request.config.model.as_deref().filter(|m| !m.is_empty())
            && config_option(&options, "model").is_none_or(|(current, _)| current != model)
            && let Err(e) = set.apply(&mut options, "model", model).await
        {
            let message = format!("Grok couldn't switch to {model}: {e}");
            drop(client);
            tokio::spawn(async move { retire(&mut child).await });
            return Err(message);
        }
        if let Some(wanted) = request.config.reasoning
            && let Some((current, values)) = config_option(&options, "reasoning_effort")
        {
            let mut offered: Vec<_> = values.iter().filter_map(|v| ReasoningLevel::parse(v)).collect();
            offered.sort();
            if let Some(fit) = closest_level(&offered, wanted).map(ReasoningLevel::as_str)
                && fit != current
            {
                // An effort it won't take leaves the model's default.
                let _ = set.apply(&mut options, "reasoning_effort", fit).await;
            }
        }
        let model = config_option(&options, "model")
            .map(|(current, _)| current.to_owned())
            .filter(|m| !m.is_empty());

        let access = if launch.text { AccessMode::Supervised } else { request.config.access };
        let plan = request.config.plan && !launch.text;
        let (replies, replies_rx) = mpsc::unbounded_channel();
        let mut session = Self {
            normalizer: Normalizer::default(),
            client,
            child,
            incoming,
            stderr,
            events,
            session_id,
            folder: request.cwd.clone(),
            commands_cache: Arc::clone(&launch.commands),
            access,
            plan,
            text: launch.text,
            // A resumed session keeps the mode it was left in.
            mode: if request.resume.is_some() { String::new() } else { "default".into() },
            model,
            model_state: info["_meta"]["modelState"].clone(),
            resume_note,
            turn: None,
            prompts: 0,
            queue: VecDeque::new(),
            pending: HashMap::new(),
            interrupt_deadline: None,
            replies,
            replies_rx,
            closing: false,
        };
        session.apply_mode().await;
        Ok(session)
    }

    /// Puts the session in the mode plan mode calls for.
    async fn apply_mode(&mut self) {
        let wanted = mode_for(self.plan, self.text);
        if self.mode == wanted {
            return;
        }
        let params = json!({ "sessionId": self.session_id, "modeId": wanted });
        match self.client.request("session/set_mode", params).await {
            Ok(_) => self.mode = wanted.to_owned(),
            Err(e) => eprintln!("[grok] setting mode {wanted}: {e}"),
        }
    }

    async fn run(mut self, first: Prompt, mut commands: mpsc::UnboundedReceiver<RunCommand>) {
        let started = async {
            self.report_cached_commands().await?;
            self.begin(first).await
        };
        if started.await.is_err() {
            return self.abandon();
        }
        let mut commands_open = true;
        loop {
            let outcome = tokio::select! {
                message = self.incoming.recv() => match message {
                    Some(Incoming::Notification { method, params }) => self.on_notification(&method, &params).await,
                    Some(Incoming::Request { id, method, params }) => self.on_request(id, &method, &params).await,
                    None => break, // The agent exited.
                },
                command = commands.recv(), if commands_open => match command {
                    Some(command) => self.on_command(command).await,
                    None => {
                        commands_open = false;
                        self.close();
                        Ok(())
                    }
                },
                Some(reply) = self.replies_rx.recv() => self.on_prompted(reply).await,
                _ = sleep_until(self.interrupt_deadline) => self.end_turn(DoneStatus::Interrupted, None, Vec::new()).await,
            };
            if outcome.is_err() {
                return self.abandon();
            }
            if self.closing && self.turn.is_none() {
                break;
            }
        }
        self.finish().await;
    }

    /// The commands an earlier session in this folder listed, until this
    /// one lists its own.
    async fn report_cached_commands(&self) -> Result<(), Gone> {
        if self.text {
            return Ok(());
        }
        let cached = self.commands_cache.lock().unwrap().get(&self.folder).cloned();
        match cached {
            Some(commands) => self.emit(AgentEvent::AvailableCommands { commands }).await,
            None => Ok(()),
        }
    }

    /// Starts a turn on the user's prompt.
    async fn begin(&mut self, prompt: Prompt) -> Result<(), Gone> {
        let session_id = self.session_id.clone();
        self.emit(AgentEvent::SessionStarted { session_id }).await?;
        if let Some(message) = self.resume_note.take() {
            self.emit(AgentEvent::Error { message }).await?;
        }
        // A plan approved last turn left grok's plan mode; one asked for
        // since puts it back.
        self.apply_mode().await;
        self.normalizer.start_turn();
        self.prompts += 1;
        let seq = self.prompts;
        self.turn = Some(seq);

        let text = attachments::prompt_with_attachments(&prompt.text, &prompt.files);
        let mut content = vec![json!({ "type": "text", "text": text })];
        for image in attachments::load_images(&prompt.files).await {
            content.push(json!({ "type": "image", "mimeType": image.media_type, "data": image.data }));
        }
        let request = self.client.request(
            "session/prompt",
            json!({ "sessionId": self.session_id, "prompt": content }),
        );
        let replies = self.replies.clone();
        tokio::spawn(async move {
            let _ = replies.send(Prompted { seq, result: request.await });
        });
        Ok(())
    }

    /// The prompt `seq` ended. One the run already gave up on is dropped.
    async fn on_prompted(&mut self, reply: Prompted) -> Result<(), Gone> {
        if self.turn != Some(reply.seq) {
            return Ok(());
        }
        let interrupted = self.interrupt_deadline.is_some();
        match reply.result {
            Ok(result) => {
                let usage = self.usage(&result["_meta"]);
                let (status, error) = match result["stopReason"].as_str().unwrap_or_default() {
                    _ if interrupted => (DoneStatus::Interrupted, None),
                    "cancelled" => (DoneStatus::Interrupted, None),
                    "refusal" => (DoneStatus::Errored, Some("The model refused to continue.".to_owned())),
                    "max_tokens" => (
                        DoneStatus::Errored,
                        Some("The reply ran past the model's output limit.".to_owned()),
                    ),
                    _ => (DoneStatus::Completed, None),
                };
                self.end_turn(status, error, usage).await
            }
            Err(_) if interrupted => self.end_turn(DoneStatus::Interrupted, None, Vec::new()).await,
            Err(message) => self.end_turn(DoneStatus::Errored, Some(message), Vec::new()).await,
        }
    }

    /// The turn's tokens (all its model calls) and how full the context is
    /// (its last call's), from the prompt's `_meta`.
    fn usage(&mut self, meta: &Value) -> Vec<AgentEvent> {
        if let Some(model) = meta["modelId"].as_str().filter(|m| !m.is_empty()) {
            self.model = Some(model.to_owned());
        }
        let mut events = Vec::new();
        if let Some(context) = meta["totalTokens"].as_u64().filter(|t| *t > 0) {
            events.push(AgentEvent::ContextUsage {
                tokens: Some(context),
                window: self
                    .model
                    .as_deref()
                    .and_then(|m| super::models::context_window(&self.model_state, m)),
                breakdown: None,
            });
        }
        let usage = &meta["usage"];
        if usage.is_object() {
            events.push(AgentEvent::Usage {
                input_tokens: usage["inputTokens"].as_u64().unwrap_or(0),
                output_tokens: usage["outputTokens"].as_u64().unwrap_or(0),
            });
        }
        events
    }

    /// Reports the turn's end, drops what it left asking, and starts the
    /// next queued prompt.
    async fn end_turn(&mut self, status: DoneStatus, error: Option<String>, usage: Vec<AgentEvent>) -> Result<(), Gone> {
        self.turn = None;
        self.interrupt_deadline = None;
        if let Some(message) = error {
            self.emit(AgentEvent::Error { message }).await?;
        }
        self.cancel_pending().await?;
        for event in usage {
            self.emit(event).await?;
        }
        self.emit(AgentEvent::Done { status }).await?;
        if !self.closing
            && let Some(next) = self.queue.pop_front()
        {
            self.begin(next).await?;
        }
        Ok(())
    }

    /// Cancels every request waiting on the user, and reports each settled.
    async fn cancel_pending(&mut self) -> Result<(), Gone> {
        for (request_id, pending) in self.pending.drain().collect::<Vec<_>>() {
            match &pending {
                Pending::Approval { rpc_id, .. } => self.client.respond(rpc_id, cancelled()),
                Pending::Questions { rpc_id, .. } | Pending::Plan { rpc_id } => {
                    self.client.respond_error(rpc_id, DISMISSED);
                }
            }
            self.emit(AgentEvent::InputResolved {
                request_id,
                response: None,
            })
            .await?;
        }
        Ok(())
    }

    async fn on_notification(&mut self, method: &str, params: &Value) -> Result<(), Gone> {
        if method != "session/update" || params["sessionId"].as_str() != Some(self.session_id.as_str()) {
            return Ok(());
        }
        let update = &params["update"];
        if update["sessionUpdate"].as_str() == Some("current_mode_update")
            && let Some(mode) = update["currentModeId"].as_str()
        {
            mode.clone_into(&mut self.mode);
            return Ok(());
        }
        let between = self.turn.is_none();
        for event in self.normalizer.update(update) {
            if let AgentEvent::AvailableCommands { commands } = &event {
                if self.text {
                    continue;
                }
                self.commands_cache
                    .lock()
                    .unwrap()
                    .insert(self.folder.clone(), commands.clone());
            } else if between && !matches!(event, AgentEvent::ContextUsage { .. }) {
                // Between turns only session state has anything to say.
                continue;
            }
            self.emit(event).await?;
        }
        Ok(())
    }

    async fn on_request(&mut self, id: Value, method: &str, params: &Value) -> Result<(), Gone> {
        match method {
            "session/request_permission" => self.on_permission(id, params).await,
            "_x.ai/ask_user_question" => self.on_questions(id, params).await,
            "_x.ai/exit_plan_mode" => self.on_plan(id, params).await,
            _ => {
                self.client.respond_error(&id, "VespCode doesn't handle this request.");
                Ok(())
            }
        }
    }

    async fn on_permission(&mut self, id: Value, params: &Value) -> Result<(), Gone> {
        let tool = &params["toolCall"];
        let call_id = tool["toolCallId"].as_str().unwrap_or_default().to_owned();
        let options = params["options"].as_array().cloned().unwrap_or_default();
        if self.text {
            self.client.respond(&id, choose(&options, ApprovalDecision::Deny));
            return Ok(());
        }

        // The call as it stands, in the transcript first.
        if self.turn.is_some() {
            for event in self.normalizer.update(tool) {
                if matches!(event, AgentEvent::ToolCall { .. }) {
                    self.emit(event).await?;
                }
            }
        }
        let kind = tool["kind"].as_str().unwrap_or_default();
        let free = self.access == AccessMode::FullAccess || (self.access == AccessMode::AutoAcceptEdits && kind == "edit");
        if free {
            self.client.respond(&id, choose(&options, ApprovalDecision::Allow));
            return Ok(());
        }
        let title = match kind {
            "execute" => "Run command".to_owned(),
            "edit" => "Edit file".to_owned(),
            "delete" => "Delete file".to_owned(),
            "move" => "Move file".to_owned(),
            "fetch" => "Fetch from the web".to_owned(),
            _ => tool["title"]
                .as_str()
                .map(str::trim)
                .filter(|t| !t.is_empty())
                .map_or_else(|| "Allow tool".to_owned(), str::to_owned),
        };
        // Why grok asks, when it's more than the call itself (a change to
        // its own config).
        let reason = params["_meta"]["description"]
            .as_str()
            .map(str::trim)
            .filter(|r| !r.is_empty())
            .map(str::to_owned);
        let request_id = request_key("grok", &id);
        let request = InputRequest::Approval {
            title,
            call: self.normalizer.call(&call_id).cloned(),
            tool_call_id: Some(call_id).filter(|i| !i.is_empty()),
            reason,
        };
        self.pending
            .insert(request_id.clone(), Pending::Approval { rpc_id: id, options });
        self.emit(AgentEvent::InputRequested { request_id, request }).await
    }

    /// `ask_user_question`: `{ questions: [{ question, options: [{ label,
    /// description }], multiSelect }] }`.
    async fn on_questions(&mut self, id: Value, params: &Value) -> Result<(), Gone> {
        if self.text || self.turn.is_none() {
            self.client.respond_error(&id, DISMISSED);
            return Ok(());
        }
        let mut asked = Vec::new();
        let mut questions = Vec::new();
        for (n, q) in params["questions"].as_array().map(Vec::as_slice).unwrap_or_default().iter().enumerate() {
            let Some(text) = q["question"].as_str().map(str::trim).filter(|t| !t.is_empty()) else {
                continue;
            };
            let multi = q["multiSelect"].as_bool() == Some(true);
            let question_id = format!("q{n}");
            asked.push((question_id.clone(), text.to_owned(), multi));
            questions.push(UserInputQuestion {
                id: question_id,
                header: q["header"]
                    .as_str()
                    .map(str::trim)
                    .filter(|h| !h.is_empty())
                    .unwrap_or("Question")
                    .to_owned(),
                question: text.to_owned(),
                options: q["options"]
                    .as_array()
                    .map(Vec::as_slice)
                    .unwrap_or_default()
                    .iter()
                    .filter_map(|o| {
                        Some(UserInputOption {
                            label: o["label"].as_str().map(str::trim).filter(|l| !l.is_empty())?.to_owned(),
                            description: o["description"]
                                .as_str()
                                .map(str::trim)
                                .filter(|d| !d.is_empty())
                                .map(str::to_owned),
                        })
                    })
                    .collect(),
                multi_select: multi,
            });
        }
        if questions.is_empty() {
            self.client.respond_error(&id, "No question to ask.");
            return Ok(());
        }
        let request_id = request_key("grok", &id);
        self.pending.insert(
            request_id.clone(),
            Pending::Questions {
                rpc_id: id,
                questions: asked,
            },
        );
        self.emit(AgentEvent::InputRequested {
            request_id,
            request: InputRequest::Questions { questions },
        })
        .await
    }

    /// `exit_plan_mode`: `{ planContent }`, asked whatever the access mode.
    async fn on_plan(&mut self, id: Value, params: &Value) -> Result<(), Gone> {
        if self.text || self.turn.is_none() {
            self.client.respond_error(&id, DISMISSED);
            return Ok(());
        }
        let plan = params["planContent"].as_str().unwrap_or_default().trim().to_owned();
        let request_id = request_key("grok", &id);
        self.pending.insert(request_id.clone(), Pending::Plan { rpc_id: id });
        self.emit(AgentEvent::InputRequested {
            request_id,
            request: InputRequest::Plan { plan },
        })
        .await
    }

    async fn on_command(&mut self, command: RunCommand) -> Result<(), Gone> {
        match command {
            RunCommand::Send { prompt, attachments } => {
                if self.closing {
                    return Ok(());
                }
                let prompt = Prompt {
                    text: prompt,
                    files: attachments,
                };
                if self.turn.is_some() {
                    self.queue.push_back(prompt);
                    Ok(())
                } else {
                    self.begin(prompt).await
                }
            }
            RunCommand::Answer { request_id, response } => self.answer(request_id, response).await,
            RunCommand::SetModes { access, plan } => {
                self.access = access;
                self.plan = plan;
                self.apply_mode().await;
                Ok(())
            }
            // The agent's background work ends with its turn.
            RunCommand::StopTask { .. } => Ok(()),
            // It never warms, so its server is set as it starts.
            RunCommand::SetMcp(_) => Ok(()),
            RunCommand::Interrupt => {
                if self.turn.is_none() || self.interrupt_deadline.is_some() {
                    return Ok(());
                }
                // Whatever the turn waited on is cancelled, so it can stop.
                self.cancel_pending().await?;
                self.client
                    .notify("session/cancel", json!({ "sessionId": self.session_id }));
                self.interrupt_deadline = Some(Instant::now() + INTERRUPT_SETTLE);
                Ok(())
            }
            RunCommand::Close => {
                self.close();
                Ok(())
            }
        }
    }

    /// Ends the session once the turn in flight ends.
    fn close(&mut self) {
        self.closing = true;
        self.queue.clear();
    }

    async fn answer(&mut self, request_id: String, response: InputResponse) -> Result<(), Gone> {
        let Some(pending) = self.pending.remove(&request_id) else {
            return Ok(());
        };
        self.emit(AgentEvent::InputResolved {
            request_id,
            response: Some(response.clone()),
        })
        .await?;
        match (pending, response) {
            (Pending::Approval { rpc_id, options }, response) => {
                let decision = match response {
                    InputResponse::Approval { decision } => decision,
                    _ => ApprovalDecision::Deny,
                };
                self.client.respond(&rpc_id, choose(&options, decision));
            }
            (Pending::Questions { rpc_id, questions }, InputResponse::Questions { answers }) => {
                self.client.respond(&rpc_id, question_answers(&questions, answers));
            }
            (Pending::Plan { rpc_id }, InputResponse::Plan { approve: true, .. }) => {
                // Implementing leaves plan mode: grok switches itself.
                self.plan = false;
                self.client.respond(&rpc_id, json!({ "outcome": "approved" }));
            }
            (Pending::Plan { rpc_id }, InputResponse::Plan { feedback, .. }) => {
                let feedback = feedback.as_deref().map(str::trim).filter(|f| !f.is_empty());
                let result = match feedback {
                    Some(feedback) => json!({ "feedback": feedback }),
                    None => json!({}),
                };
                self.client.respond(&rpc_id, result);
            }
            (Pending::Questions { rpc_id, .. } | Pending::Plan { rpc_id }, _) => {
                self.client.respond_error(&rpc_id, DISMISSED);
            }
        }
        Ok(())
    }

    /// Nobody listens any more: the agent goes down in the background.
    fn abandon(self) {
        let Session { client, mut child, .. } = self;
        drop(client);
        tokio::spawn(async move { retire(&mut child).await });
    }

    /// The agent exited or the run closed. A turn still in flight ends here.
    async fn finish(self) {
        let in_flight = self.turn.is_some();
        let Session {
            client,
            mut child,
            stderr,
            events,
            closing,
            ..
        } = self;
        drop(client); // Closes stdin: the agent saves and exits.
        let status = retire(&mut child).await;
        if in_flight {
            cli::end_cut_turn(&events, closing, "Grok", &stderr, status).await;
        }
    }

    async fn emit(&self, event: AgentEvent) -> Result<(), Gone> {
        self.events.send(event).await.map_err(|_| Gone)
    }
}

/// `ask_user_question`'s answer: each question's text to its answer, a list
/// where it takes several.
fn question_answers(questions: &[(String, String, bool)], answers: Vec<vespcode_proto::UserInputAnswer>) -> Value {
    let mut by_question = Map::new();
    for answer in answers {
        let Some((_, text, multi)) = questions.iter().find(|(id, ..)| *id == answer.question_id) else {
            continue;
        };
        let labels: Vec<String> = answer
            .labels
            .into_iter()
            .map(|l| l.trim().to_owned())
            .filter(|l| !l.is_empty())
            .collect();
        let value = match (labels.as_slice(), multi) {
            ([], _) => continue,
            (_, true) => json!(labels),
            ([one], false) => json!(one),
            (_, false) => json!(labels.join(", ")),
        };
        by_question.insert(text.clone(), value);
    }
    json!({ "outcome": "accepted", "answers": by_question })
}

/// Waits for an agent whose stdin closed to save and exit, then stops it.
async fn retire(child: &mut Child) -> Option<std::process::ExitStatus> {
    if let Ok(status) = tokio::time::timeout(EXIT_GRACE, child.wait()).await {
        return status.ok();
    }
    acp::retire(child).await
}

#[cfg(test)]
mod tests {
    use vespcode_proto::UserInputAnswer;

    use super::*;

    #[test]
    fn plan_mode_maps_onto_modes() {
        assert_eq!(mode_for(false, false), "default");
        assert_eq!(mode_for(true, false), "plan");
        assert_eq!(mode_for(true, true), "default");
    }

    /// As grok 1.0.100 takes them: `{ outcome: "accepted", answers: { "<question>": "<label>" } }`.
    #[test]
    fn answers_go_by_question_text() {
        let questions = vec![
            ("q0".to_owned(), "Which letter do you want?".to_owned(), false),
            ("q1".to_owned(), "Which colors?".to_owned(), true),
            ("q2".to_owned(), "Skipped?".to_owned(), false),
        ];
        let answers = vec![
            UserInputAnswer { question_id: "q0".into(), labels: vec!["A".into()] },
            UserInputAnswer { question_id: "q1".into(), labels: vec!["red".into(), "blue".into()] },
            UserInputAnswer { question_id: "q2".into(), labels: vec![] },
        ];
        assert_eq!(
            question_answers(&questions, answers),
            json!({ "outcome": "accepted", "answers": { "Which letter do you want?": "A", "Which colors?": ["red", "blue"] } })
        );
    }

    #[test]
    fn auth_errors_read_as_signed_out() {
        assert!(signed_out("Authentication required"));
        assert!(signed_out("Please log in with `grok login`"));
        assert!(!signed_out("no such folder"));
    }
}
