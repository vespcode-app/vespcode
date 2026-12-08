//! vespcode-engine — chats and their live runs, over the store.
//!
//! Each chat has at most one live run: started by its first prompt (resuming
//! the CLI's session, so the agent remembers the chat), kept for the prompts
//! after, and closed once it has sat idle for the idle timeout (never while
//! it has background work). A run may also start ahead of a prompt, as one
//! is typed ([`warm`]). Every event is recorded in the store and passed
//! on to watchers: `watch_chats` hears the chat list and each chat's live
//! [`Session`] (running, queued prompts, background tasks, context), and
//! `watch_messages` one chat's transcript, each a snapshot first and then
//! every change.
//!
//! A prompt sent while a turn runs waits in the chat's queue and goes once
//! the turn ends, or stops it ([`SendMode`]). After the user stops a turn the
//! queue is held until a turn they start ends, or one is sent now.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use vespcode_git::{Checkpoints, GitError};
use vespcode_harness::{Harness, HarnessError, RunHandle};
use vespcode_proto::{
    AgentEvent, Attachment, BackgroundTask, BackgroundTaskKind, Chat, ChatConfig, ChatsUpdate, ContextWindow, DoneStatus,
    HarnessId, InputResponse, McpServer, MessagePart, MessagesUpdate, NewWorktree, QueuedPrompt, RunRequest, SecretRequest,
    Session, WorktreeStep, has_running_spawn, has_spawn,
};
use vespcode_store::{Store, StoreError, Turn, new_id, now_ms};
use tokio::sync::{mpsc, oneshot};

mod agents;
mod branches;
mod checkpoints;
mod handoff;
mod queue;
mod take_back;
mod text_runs;
mod titles;
mod warm;

use checkpoints::CheckpointState;
use warm::WarmState;

pub use agents::{ChildAgent, ChildState, ChildStatus, MAX_WORKING_CHILDREN};

pub type WatchId = u64;

/// Ended turns kept for their background subagents to report into.
const MAX_ENDED: usize = 8;

/// Locks `mutex`, carrying on past a panic in another holder.
fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// What a background task goes by, to its agent.
fn task_label(task: &BackgroundTask) -> String {
    let kind = match task.kind {
        BackgroundTaskKind::Agent => "agent",
        BackgroundTaskKind::Shell => "command",
        BackgroundTaskKind::Monitor => "monitor",
        BackgroundTaskKind::Other => "task",
    };
    match task.description.trim() {
        "" => format!("{kind} {}", task.id),
        description => format!("{kind} {} ({description})", task.id),
    }
}

/// Tells the agent its background work went down with the session: it was
/// promised word of it, and none will come.
fn lost_work_note(lost: &[String]) -> String {
    format!(
        "[Note from VespCode, not the user: the session restarted. This background work was still running and \
         ended with it, unfinished; no completion notice will arrive for it: {}. Restart what you still need.]",
        lost.join("; ")
    )
}

#[derive(Debug, thiserror::Error)]
pub enum EngineError {
    #[error(transparent)]
    Store(#[from] StoreError),
    #[error("no chat {0}")]
    NotFound(String),
    #[error("the chat's agent isn't running")]
    NotRunning,
    #[error("Wait for the agent to finish first.")]
    Busy,
    #[error("Another chat is working in this folder; wait for it to finish first.")]
    FolderBusy,
    #[error("There's no checkpoint of this turn.")]
    NoCheckpoint,
    #[error("Send a prompt first.")]
    NothingToHandOff,
    #[error(transparent)]
    Git(#[from] GitError),
    #[error("Chats started by an agent can't start chats of their own.")]
    Nested,
    #[error("Give the chat a prompt.")]
    EmptyPrompt,
    #[error("{0} of this chat's chats are already working; wait for one to finish.")]
    TooManyChildren(usize),
    #[error("{0} isn't a chat you started.")]
    NotAChild(String),
}

pub type Result<T> = std::result::Result<T, EngineError>;

/// What the engine runs things with: the harnesses and the settings in the
/// app, mock harnesses in tests.
pub struct Hooks {
    /// Run chats' agents (each chat's `config.harness`), and the text runs.
    pub harnesses: Vec<Arc<dyn Harness>>,
    /// What a text run for this use (a chat's title, a worktree's branch
    /// name) runs on; `None` while that use is off. Read as each one starts.
    pub text_model: Box<dyn Fn(TextUse) -> Option<TextModel> + Send + Sync>,
    /// How long a run may sit between turns before it's closed; read as each
    /// turn ends, so a settings change applies from the next one.
    pub idle: Box<dyn Fn() -> Duration + Send + Sync>,
    /// Where new worktrees go and how they're named; read as each is made
    /// (and as a worktree chat is deleted).
    pub worktrees: Box<dyn Fn() -> WorktreeOptions + Send + Sync>,
    /// Where turns' checkpoints keep their files.
    pub checkpoints: PathBuf,
}

/// What a text run runs on.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TextModel {
    pub harness: HarnessId,
    /// Empty for the harness's default.
    pub model: String,
}

/// What a text run is for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TextUse {
    /// A chat's title, from its first prompt.
    Title,
    /// A worktree's semantic branch name, from the chat's first prompt.
    Branch,
    /// A summary of a chat handed to another agent.
    Handoff,
}

/// How chats' worktrees are made and cleaned up.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WorktreeOptions {
    /// New worktrees go in a subfolder each of this.
    pub dir: PathBuf,
    /// Branches are `<type>/<slug>`, both written by a text run, rather than
    /// `<prefix>/<slug>`.
    pub semantic: bool,
    /// With static naming, the prefix; empty for just the slug.
    pub prefix: String,
    /// Deleting a worktree chat deletes its branch too, merged or not.
    pub delete_branch: bool,
}

impl Default for WorktreeOptions {
    fn default() -> Self {
        Self {
            dir: std::env::temp_dir().join("vespcode-worktrees"),
            semantic: false,
            prefix: "vespcode".into(),
            delete_branch: false,
        }
    }
}

/// What sending does while the chat's turn runs.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SendMode {
    /// Queue it; it goes once the turn ends.
    Queue,
    /// Queue it; once the turn's running tool calls finish, the turn is
    /// stopped and it goes next. A turn that ends first just starts it.
    AfterTool,
    /// Stop the turn and send it next.
    Now,
}

type ChatsSink = Box<dyn Fn(ChatsUpdate) -> bool + Send>;
type MessagesSink = Box<dyn Fn(MessagesUpdate) -> bool + Send>;

#[derive(Clone)]
pub struct Engine {
    shared: Arc<Shared>,
}

struct Shared {
    store: Store,
    hooks: Hooks,
    checkpoints: Checkpoints,
    state: Mutex<State>,
    /// VespCode's own MCP server, launched beside each chat's agent.
    mcp: Mutex<Option<McpServer>>,
}

#[derive(Default)]
struct State {
    runs: HashMap<String, Live>,
    /// Chats' live state; a chat without an entry has a blank one.
    sessions: HashMap<String, Session>,
    watchers: Watchers,
    next_run: u64,
    /// Chats whose title is being written.
    titling: HashSet<String>,
    /// Chats whose handoff summary is being written, and that handoff's id:
    /// their prompts wait in the queue.
    summarizing: HashMap<String, String>,
    /// Background work a chat's run took down with it when it exited on its
    /// own: its agent, still expecting to hear of it, is told with the next
    /// prompt.
    lost: HashMap<String, Vec<String>>,
    /// Chats whose last prompt was taken back: their agent, which may have
    /// read it, is told with the next one.
    taken_back: HashSet<String>,
    checkpoints: CheckpointState,
    warm: WarmState,
}

struct Live {
    /// Tells this run from a later one of the same chat.
    id: u64,
    handle: RunHandle,
    /// The turn in flight; none between turns.
    turn: Option<Turn>,
    /// Turns that ended while their subagents worked on in the background,
    /// oldest first (at most [`MAX_ENDED`]): where those subagents report.
    ended: Vec<Turn>,
    /// The user stopped the turn in flight.
    stopped: bool,
    /// Set while a stop waits to take the turn's prompt back ([`Engine::stop`]).
    take_back: Option<oneshot::Sender<QueuedPrompt>>,
    /// Queued prompts ([`SendMode::AfterTool`]) that stop the turn in flight
    /// once its running tool calls finish.
    after_tool: Vec<String>,
    /// Turns finished, so an idle timer can tell whether another came since.
    finished: u64,
    /// The chat's config changed while the run had a turn or background work
    /// going: it closes once both are over, and the next prompt resumes the
    /// session with the new one. A prompt sent while the work still runs is
    /// refused, since restarting would end the work.
    stale: bool,
}

/// How long a chat's streamed events gather before going to its watchers
/// together: a token at a time would be a message (and a render) each.
const EVENT_BATCH: Duration = Duration::from_millis(24);

#[derive(Default)]
struct Watchers {
    next: WatchId,
    chats: Vec<(WatchId, ChatsSink)>,
    messages: Vec<(WatchId, String, MessagesSink)>,
    /// Chats' events held back ([`Watchers::event`]), oldest first; they go
    /// once [`EVENT_BATCH`] has passed, or ahead of the chat's next other update.
    pending: HashMap<String, Vec<MessagesUpdate>>,
}

impl Watchers {
    fn id(&mut self) -> WatchId {
        self.next += 1;
        self.next
    }

    /// Sends to every chats watcher, dropping the ones whose receiver is gone.
    fn chats(&mut self, update: ChatsUpdate) {
        self.chats.retain(|(_, sink)| sink(update.clone()));
    }

    /// Sends to the chat's watchers, after the events held back for them.
    fn messages(&mut self, chat_id: &str, update: MessagesUpdate) {
        self.flush(chat_id);
        self.send(chat_id, update);
    }

    /// Holds back an event of the chat's reply `message_id`, to go with the
    /// ones after it; back-to-back text merges into one. True when it's the
    /// first held, so a flush is due in [`EVENT_BATCH`].
    fn event(&mut self, chat_id: &str, message_id: String, event: AgentEvent) -> bool {
        if !self.messages.iter().any(|(_, chat, _)| chat == chat_id) {
            return false;
        }
        let pending = self.pending.entry(chat_id.to_owned()).or_default();
        let first = pending.is_empty();
        match pending.last_mut() {
            Some(MessagesUpdate::Events { message_id: id, events }) if *id == message_id => {
                match (events.last_mut(), event) {
                    (Some(AgentEvent::TextDelta { text }), AgentEvent::TextDelta { text: more })
                    | (Some(AgentEvent::ReasoningDelta { text }), AgentEvent::ReasoningDelta { text: more }) => {
                        text.push_str(&more);
                    }
                    (_, event) => events.push(event),
                }
            }
            _ => pending.push(MessagesUpdate::Events {
                message_id,
                events: vec![event],
            }),
        }
        first
    }

    /// Sends the chat's held-back events.
    fn flush(&mut self, chat_id: &str) {
        for update in self.pending.remove(chat_id).unwrap_or_default() {
            self.send(chat_id, update);
        }
    }

    /// Sends to the chat's watchers, dropping the ones whose receiver is gone.
    fn send(&mut self, chat_id: &str, update: MessagesUpdate) {
        self.messages
            .retain(|(_, chat, sink)| chat != chat_id || sink(update.clone()));
    }
}

impl State {
    fn session(&mut self, chat_id: &str) -> &mut Session {
        self.sessions
            .entry(chat_id.to_owned())
            .or_insert_with(|| Session::new(chat_id))
    }

    /// Changes the chat's session and tells the watchers, if that changed it.
    fn update_session(&mut self, chat_id: &str, update: impl FnOnce(&mut Session)) {
        let session = self.session(chat_id);
        let before = session.clone();
        update(session);
        if *session == before {
            return;
        }
        let session = session.clone();
        if session.is_blank() {
            self.sessions.remove(chat_id);
        }
        self.watchers.chats(ChatsUpdate::Session { session });
    }

    fn working(&self, chat_id: &str) -> bool {
        self.runs.get(chat_id).is_some_and(|live| live.turn.is_some())
    }
}

impl Engine {
    pub fn new(store: Store, hooks: Hooks) -> Self {
        let engine = Self {
            shared: Arc::new(Shared {
                store,
                checkpoints: Checkpoints::new(hooks.checkpoints.clone()),
                hooks,
                state: Mutex::default(),
                mcp: Mutex::default(),
            }),
        };
        engine.recover_handoffs();
        engine.sweep_checkpoints();
        engine
    }

    /// Launches `server` (VespCode's MCP server) beside each run started from now on.
    pub fn set_mcp(&self, server: Option<McpServer>) {
        *lock(&self.shared.mcp) = server;
    }

    fn state(&self) -> MutexGuard<'_, State> {
        lock(&self.shared.state)
    }

    pub fn store(&self) -> &Store {
        &self.shared.store
    }

    pub fn harness(&self, id: HarnessId) -> Option<&Arc<dyn Harness>> {
        self.shared.hooks.harnesses.iter().find(|h| h.id() == id)
    }

    // Chats

    /// The saved chat `chat_id`.
    fn chat(&self, chat_id: &str) -> Result<Chat> {
        self.store()
            .chat(chat_id)?
            .ok_or_else(|| EngineError::NotFound(chat_id.into()))
    }

    pub fn create_chat(&self, cwd: String, config: ChatConfig) -> Result<Chat> {
        let chat = self.store().create_chat(cwd, config)?;
        self.state()
            .watchers
            .chats(ChatsUpdate::Upsert { chat: Box::new(chat.clone()) });
        Ok(chat)
    }

    /// A chat in a worktree of its own: a new branch off `worktree.base`,
    /// checked out under [`WorktreeOptions::dir`]. The chat keeps `cwd` as
    /// its project; its agent runs in the worktree. `progress` hears each
    /// step as it starts.
    pub async fn create_chat_in_worktree(
        &self,
        cwd: String,
        config: ChatConfig,
        worktree: NewWorktree,
        progress: impl Fn(WorktreeStep) + Send + Sync,
    ) -> Result<Chat> {
        // Short, since the path shows in every tool call.
        let key: String = new_id().chars().filter(char::is_ascii_alphanumeric).take(8).collect();
        let options = (self.shared.hooks.worktrees)();
        let dir = options.dir.join(key);
        let hint = worktree.hint.as_deref().unwrap_or_default();
        let (prefix, hint) = if options.semantic {
            progress(WorktreeStep::Naming);
            self.semantic_branch(hint).await
        } else {
            (options.prefix, hint.to_owned())
        };
        progress(WorktreeStep::CheckingOut {
            branch: vespcode_git::prefixed(&prefix, &vespcode_git::branch_slug(&hint)),
        });
        let made = vespcode_git::add_worktree(Path::new(&cwd), &dir, worktree.base.as_deref(), &prefix, &hint).await?;
        let saved = self.store().create_chat(cwd.clone(), config).and_then(|mut chat| {
            chat.worktree = Some(made.clone());
            self.store().save_chat(&chat)?;
            Ok(chat)
        });
        let chat = match saved {
            Ok(chat) => chat,
            Err(e) => {
                let _ = vespcode_git::remove_worktree(Path::new(&cwd), &made).await;
                return Err(e.into());
            }
        };
        self.state()
            .watchers
            .chats(ChatsUpdate::Upsert { chat: Box::new(chat.clone()) });
        Ok(chat)
    }

    /// Changes a chat and tells the watchers, if anything changed.
    fn update(&self, chat_id: &str, update: impl FnOnce(&mut Chat)) -> Result<Chat> {
        let mut state = self.state();
        self.update_locked(&mut state, chat_id, update)
    }

    fn update_locked(&self, state: &mut State, chat_id: &str, update: impl FnOnce(&mut Chat)) -> Result<Chat> {
        let before = self.chat(chat_id)?;
        let chat = self.store().update_chat(chat_id, update)?;
        if chat != before {
            state.watchers.chats(ChatsUpdate::Upsert { chat: Box::new(chat.clone()) });
        }
        Ok(chat)
    }

    /// A blank title clears it.
    pub fn rename(&self, chat_id: &str, title: Option<String>) -> Result<Chat> {
        let title = title.map(|t| t.trim().to_owned()).filter(|t| !t.is_empty());
        self.update(chat_id, |chat| chat.title = title)
    }

    /// Archiving unpins.
    pub fn set_archived(&self, chat_id: &str, archived: bool) -> Result<Chat> {
        self.update(chat_id, |chat| {
            chat.archived = archived;
            if archived {
                chat.pinned_at = None;
            }
        })
    }

    pub fn set_pinned(&self, chat_id: &str, pinned: bool) -> Result<Chat> {
        self.update(chat_id, |chat| {
            if pinned != chat.pinned_at.is_some() {
                chat.pinned_at = pinned.then(now_ms);
            }
        })
    }

    /// Sets what the chat runs on. Access and plan mode switch a live run in
    /// place. A CLI takes its model and effort only as it starts, so for
    /// those the live run closes (once a running turn ends) and the next
    /// prompt resumes the session with the new config. Another harness
    /// can't resume this one's session: the next prompt starts a new one.
    pub fn set_config(&self, chat_id: &str, config: ChatConfig) -> Result<Chat> {
        let mut state = self.state();
        let before = self.chat(chat_id)?.config;
        let chat = self.update_locked(&mut state, chat_id, |chat| {
            if chat.config.harness != config.harness {
                chat.session_id = None;
                chat.context = None;
            } else if chat.config.model != config.model
                && let Some(context) = &mut chat.context
            {
                // Another model, another window: its run reports it.
                context.window = None;
                context.breakdown = None;
            }
            chat.config = config;
        })?;
        if chat.config == before {
            return Ok(chat);
        }
        let config = &chat.config;
        if config.same_launch(&before) {
            if let Some(live) = state.runs.get(chat_id) {
                live.handle.set_modes(config.access, config.plan);
            }
            return Ok(chat);
        }
        let busy = state.sessions.get(chat_id).is_some_and(|s| !s.tasks.is_empty());
        match state.runs.get_mut(chat_id) {
            Some(live) if live.turn.is_some() || busy => live.stale = true,
            Some(_) => {
                if let Some(live) = state.runs.remove(chat_id) {
                    live.handle.close();
                }
            }
            None => {}
        }
        Ok(chat)
    }

    /// Deletes the chat and its transcript, stopping its run. Its worktree
    /// is removed in the background, once the run has let go of it; the
    /// branch is kept unless [`WorktreeOptions::delete_branch`]. Must be
    /// called inside a tokio runtime.
    pub fn delete_chat(&self, chat_id: &str) -> Result<()> {
        let mut state = self.state();
        let chat = self.store().chat(chat_id)?;
        if let Some(live) = state.runs.remove(chat_id) {
            live.handle.interrupt();
            live.handle.close();
        }
        state.sessions.remove(chat_id);
        state.summarizing.remove(chat_id);
        state.lost.remove(chat_id);
        state.taken_back.remove(chat_id);
        state.warm.leases.remove(chat_id);
        state.checkpoints.forget(chat_id);
        self.drop_checkpoints(chat_id);
        self.store().delete_chat(chat_id)?;
        state.watchers.chats(ChatsUpdate::Removed { id: chat_id.into() });
        // A handoff shares its worktree: it stays while another chat works in it.
        let shared = |root: &str| {
            self.store()
                .chats()
                .is_ok_and(|chats| chats.iter().any(|c| c.worktree.as_ref().is_some_and(|w| w.root == root)))
        };
        if let Some((cwd, worktree)) = chat.and_then(|c| Some((c.cwd, c.worktree?)))
            && !shared(&worktree.root)
        {
            let delete_branch = (self.shared.hooks.worktrees)().delete_branch;
            tokio::spawn(async move {
                let cwd = Path::new(&cwd);
                if let Err(e) = vespcode_git::remove_worktree(cwd, &worktree).await {
                    eprintln!("[engine] removing worktree {}: {e}", worktree.root);
                } else if delete_branch
                    && cwd.is_dir()
                    && let Err(e) = vespcode_git::delete(cwd, &worktree.branch).await
                {
                    eprintln!("[engine] deleting branch {}: {e}", worktree.branch);
                }
            });
        }
        Ok(())
    }

    // Turns

    /// Sends `prompt` (with `attachments`) to the chat's live run, starting
    /// one when there's none. While a turn runs it waits in the queue
    /// instead. The prompt and the reply's start are recorded at once; the
    /// reply streams to watchers from there. A run that can't start ends the
    /// reply with the error. Must be called inside a tokio runtime.
    pub fn send(&self, chat_id: &str, prompt: String, attachments: Vec<Attachment>) -> Result<()> {
        self.send_with(chat_id, prompt, attachments, SendMode::Queue)
    }

    /// [`Engine::send`], with `mode` saying what happens to a running turn.
    pub fn send_with(&self, chat_id: &str, prompt: String, attachments: Vec<Attachment>, mode: SendMode) -> Result<()> {
        self.chat(chat_id)?;
        let mut state = self.state();
        // A handoff's summary being written holds prompts back too.
        if state.working(chat_id) || state.summarizing.contains_key(chat_id) {
            let queued = QueuedPrompt {
                id: new_id(),
                prompt,
                attachments,
            };
            let id = queued.id.clone();
            state.update_session(chat_id, |s| s.queued.push(queued));
            match mode {
                SendMode::Queue => {}
                SendMode::AfterTool => {
                    if let Some(live) = state.runs.get_mut(chat_id) {
                        live.after_tool.push(id);
                    }
                }
                SendMode::Now => self.send_now(&mut state, chat_id, &id)?,
            }
            return Ok(());
        }
        // A prompt the user sends themselves lifts a hold once its turn ends.
        self.start(&mut state, chat_id, Some(prompt), attachments)
    }

    /// Starts a turn: `prompt`'s, or one the agent began on its own.
    fn start(&self, state: &mut State, chat_id: &str, prompt: Option<String>, attachments: Vec<Attachment>) -> Result<()> {
        let paths: Vec<String> = attachments.iter().map(|a| a.path.clone()).collect();
        let (mut turn, chat) = self.store().start_turn(chat_id, prompt.as_deref(), attachments)?;
        // The last turn's guess at this prompt is spent.
        state.update_session(chat_id, |s| s.suggestion = None);
        let State {
            runs,
            sessions,
            watchers,
            next_run,
            titling,
            lost,
            taken_back,
            checkpoints,
            warm,
            ..
        } = &mut *state;
        // A warm run that takes this turn is no longer on lease.
        warm.leases.remove(chat_id);
        for message in turn.user.iter().chain([&turn.assistant]) {
            let message = message.clone();
            watchers.messages(chat_id, MessagesUpdate::Upsert { message });
        }
        watchers.chats(ChatsUpdate::Upsert { chat: Box::new(chat.clone()) });
        if chat.title.is_none()
            && let Some(prompt) = &prompt
        {
            self.maybe_title(titling, chat_id, prompt);
        }

        let Some(mut prompt) = prompt else {
            // The agent's own turn: its run is live.
            self.begin_checkpoint(checkpoints, &chat, &turn);
            if let Some(live) = runs.get_mut(chat_id) {
                live.turn = Some(turn);
                live.stopped = false;
            }
            state.update_session(chat_id, |s| s.working = true);
            return Ok(());
        };

        // A handoff not yet delivered goes first, to the agent only.
        let handoff = self.with_pending_handoff(&chat, &prompt);
        if let Some(with_context) = &handoff {
            prompt = with_context.clone();
        }
        let delivered = |engine: &Self, watchers: &mut Watchers| {
            if handoff.is_none() {
                return;
            }
            match engine.store().update_chat(chat_id, |chat| {
                if let Some(h) = chat.handoffs.last_mut() {
                    h.delivered = true;
                }
            }) {
                Ok(chat) => watchers.chats(ChatsUpdate::Upsert { chat: Box::new(chat) }),
                Err(error) => eprintln!("[engine] saving {chat_id}'s handoff: {error}"),
            }
        };

        // A run older than the chat's config makes way for a new one, unless
        // that would end background work.
        if runs.get(chat_id).is_some_and(|live| live.stale) {
            if sessions.get(chat_id).is_some_and(|s| !s.tasks.is_empty()) {
                let message = "Background work is still running, and the chat's new model or settings would end it. \
                               Wait for it to finish, or stop it, then send this again.";
                self.fail_turn(watchers, &mut turn, message.into());
                return Ok(());
            }
            if let Some(live) = runs.remove(chat_id) {
                live.handle.close();
            }
        }

        // Its folder may have been deleted since; bring it back first.
        if let Some(worktree) = &chat.worktree
            && let Err(error) = vespcode_git::restore_worktree(Path::new(&chat.cwd), worktree)
        {
            let message = format!("The chat's worktree is missing and couldn't be restored: {error}");
            self.fail_turn(watchers, &mut turn, message);
            return Ok(());
        }
        self.begin_checkpoint(checkpoints, &chat, &turn);
        let restored = checkpoints.restored_note(chat_id, &prompt);
        if let Some(note) = &restored {
            prompt = format!("{note}\n\n{prompt}");
        }
        if let Some(note) = take_back::note(taken_back, &chat, &prompt) {
            prompt = format!("{note}\n\n{prompt}");
        }
        // For whichever run takes it: one live now (a warm one) started
        // after the run that lost the work.
        if let Some(lost) = lost.remove(chat_id) {
            prompt = format!("{}\n\n{prompt}", lost_work_note(&lost));
        }

        if let Some(live) = runs.get_mut(chat_id)
            && live.handle.send(prompt.clone(), paths.clone())
        {
            live.turn = Some(turn);
            live.stopped = false;
            delivered(self, watchers);
            if restored.is_some() {
                checkpoints.told(chat_id);
            }
            state.update_session(chat_id, |s| s.working = true);
            return Ok(());
        }

        let request = RunRequest {
            cwd: chat.work_dir().to_owned(),
            prompt,
            attachments: paths,
            resume: chat.session_id,
            config: chat.config,
            auto_compact_window: None,
            prompt_suggestions: false,
            mcp: lock(&self.shared.mcp).as_ref().map(|m| m.for_chat(chat_id)),
        };
        // The new-chat view's warm run, when it fits.
        let started = match warm.take_spare(&request) {
            Some(run) => Ok(run),
            None => match self.harness(request.config.harness) {
                Some(harness) => harness.run(request),
                None => Err(HarnessError::NotInstalled(request.config.harness.as_str())),
            },
        };
        match started {
            Ok(run) => {
                self.add_run(runs, next_run, chat_id, run, Some(turn));
                delivered(self, watchers);
                if restored.is_some() {
                    checkpoints.told(chat_id);
                }
                state.update_session(chat_id, |s| s.working = true);
            }
            Err(error) => {
                self.fail_turn(watchers, &mut turn, error.to_string());
                self.end_checkpoint(checkpoints, chat_id, &turn.assistant.id);
            }
        }
        Ok(())
    }

    /// Stops the chat's running turn; its run stays up for the next prompt.
    /// The queue waits until a turn the user starts ends. The chats its
    /// agent started stop with it.
    pub fn interrupt(&self, chat_id: &str) {
        {
            let mut state = self.state();
            let Some(live) = state.runs.get_mut(chat_id).filter(|live| live.turn.is_some()) else {
                return;
            };
            live.handle.interrupt();
            live.stopped = true;
            state.update_session(chat_id, |s| s.held = !s.queued.is_empty());
        }
        self.interrupt_children(chat_id);
    }

    /// Answers what the chat's turn asked. Approving a plan leaves plan mode.
    pub fn answer(&self, chat_id: &str, request_id: &str, response: InputResponse) -> Result<()> {
        let mut state = self.state();
        let live = state.runs.get(chat_id).ok_or(EngineError::NotRunning)?;
        if !live.handle.answer(request_id, response.clone()) {
            return Err(EngineError::NotRunning);
        }
        if let InputResponse::Plan { approve: true, .. } = response {
            self.update_locked(&mut state, chat_id, |chat| chat.config.plan = false)?;
        }
        Ok(())
    }

    /// Stops one of the chat's background tasks.
    pub fn stop_task(&self, chat_id: &str, task_id: &str) -> Result<()> {
        let state = self.state();
        let live = state.runs.get(chat_id).ok_or(EngineError::NotRunning)?;
        live.handle.stop_task(task_id);
        Ok(())
    }

    // Secrets

    /// Shows the chat's user a card asking for a secret.
    pub fn open_secret_request(&self, chat_id: &str, request: SecretRequest) {
        self.state().update_session(chat_id, |s| s.secrets.push(request));
    }

    /// Takes the card down, answered or not.
    pub fn close_secret_request(&self, chat_id: &str, id: &str) {
        self.state().update_session(chat_id, |s| s.secrets.retain(|r| r.id != id));
    }

    /// Records `event` into `turn` and passes it on. True when it ended the turn.
    fn record(&self, watchers: &mut Watchers, turn: &mut Turn, event: AgentEvent) -> bool {
        let chat_id = turn.chat_id.clone();
        match self.store().record(turn, &event) {
            Ok(Some(chat)) => watchers.chats(ChatsUpdate::Upsert { chat: Box::new(chat) }),
            Ok(None) => {}
            // The UI still shows it; only the saved copy misses it.
            Err(error) => eprintln!("[engine] recording {chat_id}: {error}"),
        }
        let done = match &event {
            AgentEvent::Done { status } => Some(*status),
            _ => None,
        };
        let message_id = turn.assistant.id.clone();
        if watchers.event(&chat_id, message_id, event) {
            self.flush_later(watchers, chat_id.clone());
        }
        if let Some(status) = done {
            let message = turn.assistant.clone();
            watchers.messages(&chat_id, MessagesUpdate::Upsert { message });
            watchers.chats(ChatsUpdate::TurnEnded { chat_id, status });
        }
        done.is_some()
    }

    /// Sends the chat's held-back events once [`EVENT_BATCH`] has passed;
    /// right away off the runtime, with no timer to wait on.
    fn flush_later(&self, watchers: &mut Watchers, chat_id: String) {
        let Ok(runtime) = tokio::runtime::Handle::try_current() else {
            return watchers.flush(&chat_id);
        };
        let engine = self.clone();
        runtime.spawn(async move {
            tokio::time::sleep(EVENT_BATCH).await;
            engine.state().watchers.flush(&chat_id);
        });
    }

    /// Ends `turn` with the error `message`.
    fn fail_turn(&self, watchers: &mut Watchers, turn: &mut Turn, message: String) {
        for event in [
            AgentEvent::Error { message },
            AgentEvent::Done {
                status: DoneStatus::Errored,
            },
        ] {
            self.record(watchers, turn, event);
        }
    }

    /// Makes `run` the chat's live run, with `turn` in flight (none for a
    /// warm run), and feeds it its events; returns its id.
    fn add_run(
        &self,
        runs: &mut HashMap<String, Live>,
        next_run: &mut u64,
        chat_id: &str,
        run: vespcode_harness::Run,
        turn: Option<Turn>,
    ) -> u64 {
        *next_run += 1;
        let id = *next_run;
        runs.insert(
            chat_id.into(),
            Live {
                id,
                handle: run.handle,
                turn,
                ended: Vec::new(),
                stopped: false,
                take_back: None,
                after_tool: Vec::new(),
                finished: 0,
                stale: false,
            },
        );
        tokio::spawn(self.clone().pump(chat_id.into(), id, run.events));
        id
    }

    /// Feeds run `id`'s events into its chat's turns until the process exits.
    async fn pump(self, chat_id: String, id: u64, mut events: mpsc::Receiver<AgentEvent>) {
        while let Some(event) = events.recv().await {
            self.on_event(&chat_id, id, event);
        }
        let mut state = self.state();
        if state.runs.get(&chat_id).is_none_or(|live| live.id != id) {
            return;
        }
        let live = state.runs.remove(&chat_id).expect("checked above");
        // The driver ends a turn the process died in; this is a fallback.
        if let Some(mut turn) = live.turn {
            self.fail_turn(&mut state.watchers, &mut turn, "The agent exited unexpectedly.".into());
            self.end_checkpoint(&mut state.checkpoints, &chat_id, &turn.assistant.id);
        }
        for mut last in live.ended {
            let _ = self.store().flush(&mut last);
        }
        // It exited on its own, taking its background work along.
        let lost: Vec<String> = state
            .sessions
            .get(&chat_id)
            .map(|s| s.tasks.iter().map(task_label).collect())
            .unwrap_or_default();
        if !lost.is_empty() {
            state.lost.insert(chat_id.clone(), lost);
        }
        state.update_session(&chat_id, |s| {
            s.working = false;
            s.asking = false;
            s.tasks.clear();
        });
        self.start_next(&mut state, &chat_id);
    }

    fn on_event(&self, chat_id: &str, id: u64, event: AgentEvent) {
        let mut state = self.state();
        if state.runs.get(chat_id).is_none_or(|live| live.id != id) {
            return;
        }
        // Session state: kept beside the transcript, never recorded.
        match event {
            AgentEvent::BackgroundTasks { tasks } => {
                return state.update_session(chat_id, |s| s.tasks = tasks);
            }
            AgentEvent::AvailableCommands { commands } => {
                return state.update_session(chat_id, |s| s.commands = commands);
            }
            AgentEvent::ContextUsage {
                tokens,
                window,
                breakdown,
            } => {
                // Saved with the chat, so it's still there after a restart.
                let saved = self.update_locked(&mut state, chat_id, |chat| {
                    let context = chat.context.get_or_insert_with(ContextWindow::default);
                    context.tokens = tokens.or(context.tokens);
                    context.window = window.or(context.window);
                    if breakdown.is_some() {
                        context.breakdown = breakdown;
                    }
                });
                if let Err(error) = saved {
                    eprintln!("[engine] context of {chat_id}: {error}");
                }
                return;
            }
            AgentEvent::PromptSuggestion { text } => {
                // Only for the turn that just ended, not one started since.
                if state.working(chat_id) {
                    return;
                }
                return state.update_session(chat_id, |s| s.suggestion = Some(text));
            }
            AgentEvent::Usage { .. } => return,
            _ => {}
        }
        let State { runs, watchers, .. } = &mut *state;
        let live = runs.get_mut(chat_id).expect("checked above");
        // A subagent's traffic goes to the reply that spawned it: the one in
        // flight, or one that ended while it worked on in the background.
        if let AgentEvent::Subagent { parent_tool_id, .. } = &event
            && !live.turn.as_ref().is_some_and(|t| has_spawn(&t.assistant.parts, parent_tool_id))
        {
            if let Some(at) = live.ended.iter().position(|t| has_spawn(&t.assistant.parts, parent_tool_id)) {
                let turn = &mut live.ended[at];
                self.record(watchers, turn, event);
                if !has_running_spawn(&turn.assistant.parts) {
                    let mut turn = live.ended.remove(at);
                    let _ = self.store().flush(&mut turn);
                }
            }
            return;
        }
        if live.turn.is_none() {
            // The agent started a turn of its own; anything else between
            // turns has nothing to fold into.
            if !matches!(event, AgentEvent::BackgroundTurn { .. }) {
                return;
            }
            if let Err(error) = self.start(&mut state, chat_id, None, Vec::new()) {
                eprintln!("[engine] background turn of {chat_id}: {error}");
                return;
            }
        }
        let State {
            runs,
            sessions,
            watchers,
            taken_back,
            checkpoints,
            ..
        } = &mut *state;
        let live = runs.get_mut(chat_id).expect("checked above");
        let Some(turn) = live.turn.as_mut() else {
            return;
        };
        let tool_done = matches!(event, AgentEvent::ToolResult { .. });
        let input = matches!(event, AgentEvent::InputRequested { .. } | AgentEvent::InputResolved { .. });
        let stop = matches!(event, AgentEvent::Done { status: DoneStatus::Interrupted }) && live.stopped;
        let taken = if stop && live.take_back.is_some() {
            self.take_back(watchers, turn)
        } else {
            None
        };
        if taken.is_none() && !self.record(watchers, turn, event) {
            if input {
                let asking = turn
                    .assistant
                    .parts
                    .iter()
                    .any(|p| matches!(p, MessagePart::Input { resolved: false, .. }));
                state.update_session(chat_id, |s| s.asking = asking);
            }
            if tool_done {
                self.after_tool(&mut state, chat_id);
            }
            return;
        }
        let ended = live.turn.take().expect("recorded into it");
        if taken.is_none() {
            self.end_checkpoint(checkpoints, chat_id, &ended.assistant.id);
        }
        live.after_tool.clear();
        let take_back = live.take_back.take();
        if let Some(taken) = &taken {
            if taken.fresh {
                live.stale = true;
            } else {
                taken_back.insert(chat_id.to_owned());
            }
        }
        // Its subagents still working in the background report into it.
        if has_running_spawn(&ended.assistant.parts) {
            live.ended.push(ended);
            if live.ended.len() > MAX_ENDED {
                let mut oldest = live.ended.remove(0);
                let _ = self.store().flush(&mut oldest);
            }
        }
        let stopped = std::mem::take(&mut live.stopped);
        // Background work keeps a stale run up until it's over.
        let stale = live.stale && !sessions.get(chat_id).is_some_and(|s| !s.tasks.is_empty());
        live.finished += 1;
        let finished = live.finished;
        if stale && let Some(live) = runs.remove(chat_id) {
            live.handle.close();
        }
        state.update_session(chat_id, |s| {
            s.working = false;
            s.asking = false;
            // A hold lasts until a turn the user starts ends.
            s.held &= stopped;
        });
        if let Some((sender, taken)) = take_back.zip(taken) {
            let _ = sender.send(taken.prompt);
        }
        self.start_next(&mut state, chat_id);
        if !stale {
            self.close_when_idle(chat_id.to_owned(), id, finished);
        }
    }

    /// Closes run `id` once it has sat idle for the idle timeout after its
    /// `finished`th turn, unless another turn came since. Background work
    /// keeps it up.
    fn close_when_idle(&self, chat_id: String, id: u64, finished: u64) {
        let engine = self.clone();
        tokio::spawn(async move {
            loop {
                let idle = (engine.shared.hooks.idle)();
                tokio::time::sleep(idle).await;
                let mut state = engine.state();
                let current = state
                    .runs
                    .get(&chat_id)
                    .is_some_and(|live| live.id == id && live.turn.is_none() && live.finished == finished);
                if !current {
                    return;
                }
                if state.sessions.get(&chat_id).is_some_and(|s| !s.tasks.is_empty()) {
                    continue;
                }
                if let Some(mut live) = state.runs.remove(&chat_id) {
                    for last in &mut live.ended {
                        let _ = engine.store().flush(last);
                    }
                    live.handle.close();
                }
                return;
            }
        });
    }

    // Watching

    /// The chat list and live sessions, then every change to them.
    pub fn watch_chats(&self, sink: impl Fn(ChatsUpdate) -> bool + Send + 'static) -> Result<WatchId> {
        let mut state = self.state();
        let chats = self.store().chats()?;
        let sessions = state.sessions.values().cloned().collect();
        let id = state.watchers.id();
        if sink(ChatsUpdate::Snapshot { chats, sessions }) {
            state.watchers.chats.push((id, Box::new(sink)));
        }
        Ok(id)
    }

    /// A chat's messages, a reply being written as far as it got, and its
    /// turns' checkpoints, then every change to them.
    ///
    /// A long chat's transcript is read and sent without the engine's lock,
    /// so its other chats carry on meanwhile: the watcher is registered
    /// first, and what it hears is held until the snapshot has gone.
    pub fn watch_messages(
        &self,
        chat_id: &str,
        sink: impl Fn(MessagesUpdate) -> bool + Send + Sync + 'static,
    ) -> Result<WatchId> {
        let sink = Arc::new(sink);
        // Updates since registering, until the snapshot is sent; `None` after.
        let held: Arc<Mutex<Option<Vec<MessagesUpdate>>>> = Arc::new(Mutex::new(Some(Vec::new())));
        let id = {
            let mut state = self.state();
            let id = state.watchers.id();
            let (held, sink) = (held.clone(), sink.clone());
            let gated = move |update| {
                let mut held = lock(&held);
                match held.as_mut() {
                    Some(updates) => {
                        updates.push(update);
                        true
                    }
                    None => {
                        drop(held);
                        sink(update)
                    }
                }
            };
            state.watchers.messages.push((id, chat_id.to_owned(), Box::new(gated)));
            id
        };

        // Anything saved from here on is in the read, or held (or both:
        // upserts and removals apply the same twice, checkpoints come whole).
        let read = self.store().messages(chat_id).map(|m| (m, self.turn_checkpoints(chat_id)));
        let (mut messages, checkpoints) = match read {
            Ok(read) => read,
            Err(error) => {
                self.unwatch(id);
                return Err(error.into());
            }
        };

        {
            let mut state = self.state();
            // The events held back for the watchers so far go to this one's
            // held updates too...
            state.watchers.flush(chat_id);
            // ...and the replies in flight replace their saved copies, which
            // lag them by up to a second of deltas.
            let mut live = HashSet::new();
            if let Some(run) = state.runs.get(chat_id) {
                for turn in run.turn.iter().chain(run.ended.iter()) {
                    if let Some(saved) = messages.iter_mut().find(|m| m.id == turn.assistant.id) {
                        *saved = turn.assistant.clone();
                        live.insert(saved.id.clone());
                    }
                }
            }
            // So their events held so far are in the snapshot already.
            if let Some(updates) = lock(&held).as_mut() {
                updates.retain(|u| !matches!(u, MessagesUpdate::Events { message_id, .. } if live.contains(message_id)));
            }
        }

        let sent = sink(MessagesUpdate::Snapshot { messages })
            && (checkpoints.is_empty() || sink(MessagesUpdate::Checkpoints { checkpoints }));
        // Then what came meanwhile, in order, until there's no more and
        // updates go straight through.
        let sent = sent
            && loop {
                let updates = {
                    let mut held = lock(&held);
                    let updates = std::mem::take(held.as_mut().expect("held until now"));
                    if updates.is_empty() {
                        *held = None;
                        break true;
                    }
                    updates
                };
                if !updates.into_iter().all(|update| sink(update)) {
                    break false;
                }
            };
        if !sent {
            self.unwatch(id);
        }
        Ok(id)
    }

    pub fn unwatch(&self, id: WatchId) {
        let mut state = self.state();
        state.watchers.chats.retain(|(w, _)| *w != id);
        state.watchers.messages.retain(|(w, _, _)| *w != id);
    }

    // Shutdown

    /// Whether any run is live, warm ones too.
    pub fn any_live(&self) -> bool {
        let state = self.state();
        !state.runs.is_empty() || state.warm.spare.is_some()
    }

    /// Closes every run: each one's stdin closes once no login refresh is in
    /// flight. A turn cut short is closed at the next start (`Store::recover`).
    pub fn close_all(&self) {
        let mut state = self.state();
        state.warm.close();
        for (_, mut live) in state.runs.drain() {
            for turn in live.turn.iter_mut().chain(live.ended.iter_mut()) {
                let _ = self.shared.store.flush(turn);
            }
            live.handle.close();
        }
    }
}

#[cfg(test)]
mod tests;
