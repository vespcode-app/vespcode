//! Chat commands over [`Engine`]. Watchers stream over Tauri channels; the
//! ones a webview opened are dropped when it reloads, since its channels die
//! with the page.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use vespcode_engine::{Engine, Hooks, SendMode, TextModel, TextUse, WatchId, WorktreeOptions};
use vespcode_harness::Harness;
use vespcode_harness::antigravity::{Antigravity, Options as AntigravityOptions};
use vespcode_harness::codex::{Codex, Options as CodexOptions};
use vespcode_harness::claude::{Claude, Options as ClaudeOptions};
use vespcode_harness::grok::{Grok, Options as GrokOptions};
use vespcode_proto::{
    Attachment, Catalog, Chat, ChatConfig, ChatsUpdate, HandoffMode, HarnessId, InputResponse, MessagesUpdate, NewWorktree, QueuedPrompt,
    SlashCommand, WorktreeStep,
};
use vespcode_store::Store;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State, Webview};

use crate::err;
use crate::settings::{BranchNaming, BusySend, SettingsFile};

/// Opens the store under `data_dir`, closes turns a crash left open, and
/// starts the engine: Claude runs from `claude.binaryPath` (else found),
/// Codex, Antigravity and Grok from wherever they're found; runs close after
/// `chat.idleTimeoutMinutes` between prompts; chats are titled by Claude's
/// `chat.textGenerationModel` while `chat.autoTitle` is on.
pub fn engine(app: &AppHandle, data_dir: &Path) -> Result<Engine, Box<dyn std::error::Error>> {
    let store = Store::open(data_dir)?;
    let closed = store.recover()?;
    if !closed.is_empty() {
        log::info!("closed {} turns left running", closed.len());
    }
    let (claude, codex, text, idle, worktrees) = (app.clone(), app.clone(), app.clone(), app.clone(), app.clone());
    let data_dir = data_dir.to_path_buf();
    let claude = Claude::new(move || {
        let all = claude.state::<SettingsFile>().get();
        let settings = all.claude;
        let window = settings.auto_compact_window;
        ClaudeOptions {
            binary: (!settings.binary_path.is_empty()).then(|| PathBuf::from(settings.binary_path)),
            auto_compact_window: (window != 0).then_some(window),
            prompt_suggestions: all.chat.prompt_suggestions,
        }
    });
    let codex = Codex::new(move || CodexOptions {
        prompt_suggestions: codex.state::<SettingsFile>().get().chat.prompt_suggestions,
        ..CodexOptions::default()
    });
    // Up to 0.3.1 a turn's snapshot lasted a launch, and lived here.
    let old_snapshots = data_dir.join("turn-snapshots");
    if old_snapshots.is_dir() {
        std::thread::spawn(move || std::fs::remove_dir_all(old_snapshots));
    }
    let antigravity = Antigravity::new(AntigravityOptions::default);
    let grok = Grok::new(GrokOptions::default);
    Ok(Engine::new(
        store,
        Hooks {
            harnesses: vec![Arc::new(claude), Arc::new(codex), Arc::new(antigravity), Arc::new(grok)],
            text_model: Box::new(move |purpose| {
                let chat = text.state::<SettingsFile>().get().chat;
                (purpose != TextUse::Title || chat.auto_title).then_some(TextModel {
                    harness: HarnessId::Claude,
                    model: chat.text_generation_model,
                })
            }),
            idle: Box::new(move || {
                let minutes = idle.state::<SettingsFile>().get().chat.idle_timeout_minutes;
                Duration::from_secs(u64::from(minutes) * 60)
            }),
            checkpoints: data_dir.join("checkpoints"),
            worktrees: Box::new(move || {
                let settings = worktrees.state::<SettingsFile>().get().worktrees;
                WorktreeOptions {
                    dir: worktrees_dir(&worktrees, &data_dir, &settings.location),
                    semantic: settings.branch_naming == BranchNaming::Semantic,
                    prefix: settings.branch_prefix,
                    delete_branch: settings.delete_branch,
                }
            }),
        },
    ))
}

/// `worktrees.location` with a leading `~` as the home folder, when that's
/// an absolute path; else `<data dir>/worktrees`.
fn worktrees_dir(app: &AppHandle, data_dir: &Path, location: &str) -> PathBuf {
    let home = app.path().home_dir().ok();
    let expanded = match (location.strip_prefix('~'), home) {
        (Some(rest), Some(home)) if rest.is_empty() || rest.starts_with(['/', '\\']) => {
            home.join(rest.trim_start_matches(['/', '\\']))
        }
        _ => PathBuf::from(location),
    };
    if !location.is_empty() && expanded.is_absolute() {
        expanded
    } else {
        default_worktrees_dir(data_dir)
    }
}

fn default_worktrees_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("worktrees")
}

/// Where worktrees go while `worktrees.location` is empty.
#[tauri::command(async)]
pub fn worktrees_default_dir(dir: State<'_, DataDir>) -> String {
    default_worktrees_dir(&dir.0).to_string_lossy().into_owned()
}

/// The app's data folder (`~/.vespcode`, or `~/.vespcode.dev`).
pub struct DataDir(pub PathBuf);

/// Watch ids by the webview that opened them.
#[derive(Default)]
pub struct Watches(Mutex<HashMap<String, Vec<WatchId>>>);

impl Watches {
    fn add(&self, webview: &Webview, id: WatchId) {
        self.0
            .lock()
            .unwrap()
            .entry(webview.label().to_owned())
            .or_default()
            .push(id);
    }

    fn remove(&self, id: WatchId) {
        for ids in self.0.lock().unwrap().values_mut() {
            ids.retain(|w| *w != id);
        }
    }

    /// Drops every watcher `label` opened.
    pub fn clear(&self, engine: &Engine, label: &str) {
        let ids = self.0.lock().unwrap().remove(label).unwrap_or_default();
        for id in ids {
            engine.unwatch(id);
        }
    }
}

/// With `worktree`, the chat works in a worktree of its own (`worktrees.*`
/// settings); `on_progress` hears each step of making it.
#[tauri::command]
pub async fn chat_create(
    engine: State<'_, Engine>,
    cwd: String,
    config: ChatConfig,
    worktree: Option<NewWorktree>,
    on_progress: Channel<WorktreeStep>,
) -> Result<Chat, String> {
    let Some(worktree) = worktree else {
        return engine.create_chat(cwd, config).map_err(err);
    };
    let progress = move |step| {
        let _ = on_progress.send(step);
    };
    engine
        .create_chat_in_worktree(cwd, config, worktree, progress)
        .await
        .map_err(err)
}

/// Sets what the chat runs on; a live run picks it up from the next prompt.
#[tauri::command(async)]
pub fn chat_set_config(
    engine: State<'_, Engine>,
    chat_id: String,
    config: ChatConfig,
) -> Result<Chat, String> {
    engine.set_config(&chat_id, config).map_err(err)
}

/// Hands the chat to the agent `config` runs on, in the chat itself or a
/// new one; returns the chat that continues. Its next prompt carries a
/// summary of what came before.
#[tauri::command]
pub async fn chat_handoff(
    engine: State<'_, Engine>,
    chat_id: String,
    config: ChatConfig,
    mode: HandoffMode,
) -> Result<Chat, String> {
    engine.handoff(&chat_id, config, mode).await.map_err(err)
}

/// Forks the chat at `message_id` into a new one: the transcript up to that
/// message, on the same agent, folder and worktree. Returns the new chat.
#[tauri::command]
pub async fn chat_fork(engine: State<'_, Engine>, chat_id: String, message_id: String) -> Result<Chat, String> {
    engine.fork(&chat_id, &message_id).await.map_err(err)
}

/// `harness`'s models, and whether its CLI is installed.
#[tauri::command]
pub async fn harness_catalog(engine: State<'_, Engine>, harness: HarnessId) -> Result<Catalog, String> {
    Ok(harness_of(&engine, harness)?.catalog())
}

/// The commands and skills `harness` offers in `cwd` (a chat's run lists
/// its own in its session once it starts).
#[tauri::command]
pub async fn harness_commands(
    engine: State<'_, Engine>,
    harness: HarnessId,
    cwd: String,
) -> Result<Vec<SlashCommand>, String> {
    harness_of(&engine, harness)?.commands(&cwd).await.map_err(err)
}

fn harness_of(engine: &Engine, id: HarnessId) -> Result<Arc<dyn Harness>, String> {
    engine
        .harness(id)
        .cloned()
        .ok_or_else(|| format!("no {} harness", id.as_str()))
}

/// Sends a prompt with the files attached to it ([`attachment_save`]); the
/// reply streams to the chat's message watchers. While a turn runs it
/// waits in the chat's queue, or stops it after its running tool call or at
/// once (`chat.busySend`).
#[tauri::command]
pub async fn chat_send(
    app: AppHandle,
    engine: State<'_, Engine>,
    chat_id: String,
    prompt: String,
    attachments: Option<Vec<Attachment>>,
) -> Result<(), String> {
    let attachments = attachments.unwrap_or_default();
    if let Some(stray) = attachments
        .iter()
        .find(|a| !engine.store().is_attachment(Path::new(&a.path)))
    {
        return Err(format!("{} isn't an attachment", stray.path));
    }
    // `chat.busySend`: a prompt sent mid-turn waits, or stops the turn.
    let mode = match app.state::<SettingsFile>().get().chat.busy_send {
        BusySend::Queue => SendMode::Queue,
        BusySend::AfterTool => SendMode::AfterTool,
        BusySend::Interrupt => SendMode::Now,
    };
    engine.send_with(&chat_id, prompt, attachments, mode).map_err(err)
}

/// Starts the chat's agent ahead of its next prompt, as the user types it;
/// unused, it closes after a couple of minutes. Each call renews that.
#[tauri::command]
pub async fn chat_warm(engine: State<'_, Engine>, chat_id: String) -> Result<(), String> {
    engine.warm(&chat_id).map_err(err)
}

/// [`chat_warm`] for the new-chat view: an agent in `cwd` on `config`, for
/// the chat its prompt makes.
#[tauri::command]
pub async fn chat_warm_new(engine: State<'_, Engine>, cwd: String, config: ChatConfig) -> Result<(), String> {
    engine.warm_new(&cwd, &config);
    Ok(())
}

/// Stops the chat's running turn; its run stays up for the next prompt. With
/// `take_back`, a prompt not answered yet leaves the chat and is returned,
/// once the turn has ended.
#[tauri::command]
pub async fn chat_interrupt(
    engine: State<'_, Engine>,
    chat_id: String,
    take_back: bool,
) -> Result<Option<QueuedPrompt>, String> {
    if take_back {
        return Ok(engine.stop(&chat_id).await);
    }
    engine.interrupt(&chat_id);
    Ok(None)
}

/// Answers a question or approval the chat's turn waits on.
#[tauri::command(async)]
pub fn chat_answer(
    engine: State<'_, Engine>,
    chat_id: String,
    request_id: String,
    response: InputResponse,
) -> Result<(), String> {
    engine.answer(&chat_id, &request_id, response).map_err(err)
}

/// Stops one of the chat's background tasks.
#[tauri::command(async)]
pub fn chat_stop_task(engine: State<'_, Engine>, chat_id: String, task_id: String) -> Result<(), String> {
    engine.stop_task(&chat_id, &task_id).map_err(err)
}

/// Drops the queued prompt `id`; false if it was sent already.
#[tauri::command(async)]
pub fn chat_queue_cancel(engine: State<'_, Engine>, chat_id: String, id: String) -> bool {
    engine.cancel_queued(&chat_id, &id)
}

/// Stops the running turn and sends the queued prompt `id` next.
#[tauri::command(async)]
pub fn chat_queue_send_now(engine: State<'_, Engine>, chat_id: String, id: String) -> Result<(), String> {
    engine.send_queued_now(&chat_id, &id).map_err(err)
}

#[tauri::command(async)]
pub fn chat_queue_reorder(engine: State<'_, Engine>, chat_id: String, ids: Vec<String>) {
    engine.reorder_queued(&chat_id, &ids);
}

/// Largest file that can be attached.
const MAX_ATTACHMENT_BYTES: usize = 32 * 1024 * 1024;

/// Keeps a copy of a file to send with a prompt; `data` is its base64.
#[tauri::command]
pub async fn attachment_save(engine: State<'_, Engine>, name: String, data: String) -> Result<Attachment, String> {
    use base64::Engine as _;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data.as_bytes())
        .map_err(err)?;
    if bytes.len() > MAX_ATTACHMENT_BYTES {
        return Err(format!("{name} is too big to attach (32 MB at most)."));
    }
    engine.store().save_attachment(&name, &bytes).map_err(err)
}

/// Copies a file on disk to send with a prompt.
#[tauri::command]
pub async fn attachment_add(engine: State<'_, Engine>, path: String) -> Result<Attachment, String> {
    let path = PathBuf::from(path);
    let meta = std::fs::metadata(&path).map_err(err)?;
    if !meta.is_file() {
        return Err(format!("{} isn't a file", path.display()));
    }
    if meta.len() as usize > MAX_ATTACHMENT_BYTES {
        return Err(format!("{} is too big to attach (32 MB at most).", path.display()));
    }
    let bytes = std::fs::read(&path).map_err(err)?;
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    engine.store().save_attachment(&name, &bytes).map_err(err)
}

/// An attachment's bytes as a `data:` URL, for previews. Also an image Codex
/// generated, where Codex keeps it.
#[tauri::command]
pub async fn attachment_data_url(engine: State<'_, Engine>, path: String, mime_type: String) -> Result<String, String> {
    use base64::Engine as _;
    let generated = !engine.store().is_attachment(Path::new(&path));
    if generated && !is_generated_image(Path::new(&path)) {
        return Err(format!("{path} isn't an attachment"));
    }
    let bytes = std::fs::read(&path).map_err(err)?;
    let mime_type = if generated {
        vespcode_harness::attachments::image_type(&bytes)
            .ok_or_else(|| format!("{path} isn't an image"))?
            .to_owned()
    } else {
        mime_type
    };
    // Without a charset, a data URL's text is read as windows-1252, so a page
    // with no `<meta charset>` shows its UTF-8 as mojibake.
    let charset = if mime_type.starts_with("text/") && !mime_type.contains("charset") { ";charset=utf-8" } else { "" };
    Ok(format!(
        "data:{mime_type}{charset};base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes)
    ))
}

/// Whether `path` is a file in Codex's generated images.
fn is_generated_image(path: &Path) -> bool {
    let Some(root) = vespcode_harness::codex::generated_images_dir() else {
        return false;
    };
    match (path.canonicalize(), root.canonicalize()) {
        (Ok(path), Ok(root)) => path.starts_with(root) && path.is_file(),
        _ => false,
    }
}

/// A blank title clears it.
#[tauri::command(async)]
pub fn chat_rename(
    engine: State<'_, Engine>,
    chat_id: String,
    title: Option<String>,
) -> Result<Chat, String> {
    engine.rename(&chat_id, title).map_err(err)
}

#[tauri::command(async)]
pub fn chat_set_pinned(
    engine: State<'_, Engine>,
    chat_id: String,
    pinned: bool,
) -> Result<Chat, String> {
    engine.set_pinned(&chat_id, pinned).map_err(err)
}

#[tauri::command(async)]
pub fn chat_set_archived(
    engine: State<'_, Engine>,
    chat_id: String,
    archived: bool,
) -> Result<Chat, String> {
    engine.set_archived(&chat_id, archived).map_err(err)
}

/// Deletes the chat and its transcript, stopping its agent; its worktree
/// goes in the background.
#[tauri::command]
pub async fn chat_delete(engine: State<'_, Engine>, chat_id: String) -> Result<(), String> {
    engine.delete_chat(&chat_id).map_err(err)
}

/// Every chat, then each change. Async, like `chat_watch_messages`: off the
/// main thread, which a long snapshot would otherwise hold up.
#[tauri::command]
pub async fn chat_watch(
    webview: Webview,
    engine: State<'_, Engine>,
    watches: State<'_, Watches>,
    on_update: Channel<ChatsUpdate>,
) -> Result<WatchId, String> {
    let id = engine
        .watch_chats(move |u| on_update.send(u).is_ok())
        .map_err(err)?;
    watches.add(&webview, id);
    Ok(id)
}

/// A chat's messages, then each change. Async so the snapshot (read, parsed
/// and sent whole) isn't taken on the main thread: that froze the window
/// while a long chat opened.
#[tauri::command]
pub async fn chat_watch_messages(
    webview: Webview,
    engine: State<'_, Engine>,
    watches: State<'_, Watches>,
    chat_id: String,
    on_update: Channel<MessagesUpdate>,
) -> Result<WatchId, String> {
    let id = engine
        .watch_messages(&chat_id, move |u| on_update.send(u).is_ok())
        .map_err(err)?;
    watches.add(&webview, id);
    Ok(id)
}

#[tauri::command(async)]
pub fn chat_unwatch(engine: State<'_, Engine>, watches: State<'_, Watches>, id: WatchId) {
    engine.unwatch(id);
    watches.remove(id);
}
