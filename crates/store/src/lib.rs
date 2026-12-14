//! vespcode-store — VespCode's durable state, under one data directory:
//!
//! - `vespcode.db` (SQLite): chats, messages and turns' checkpoints. Each row keeps the proto type
//!   as JSON, plus the columns queries need.
//! - `journals/{chatId}.jsonl`: every event of every run, as it arrived
//!   (see [`journal`]).
//!
//! A turn is recorded through [`Store::start_turn`] and [`Store::record`]:
//! each event is journaled, folded into the assistant message, and the
//! message saved (at most once a second while text streams). After a crash,
//! [`Store::recover`] rebuilds unfinished messages from their journals.

pub mod journal;

use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use vespcode_proto::{
    AgentEvent, Attachment, Chat, ChatConfig, DoneStatus, Message, MessagePart, MessageRole, MessageStatus, fold_event, stamp_event,
};
use rusqlite::{Connection, OptionalExtension, params};

use journal::{Journal, JournalLine};

/// How often a streaming message is saved while only deltas arrive. The
/// journal has every delta regardless.
const SAVE_INTERVAL: Duration = Duration::from_secs(1);

/// Whether `event` only adds text: the reply's own, or a subagent's in it.
fn is_delta(event: &AgentEvent) -> bool {
    match event {
        AgentEvent::TextDelta { .. } | AgentEvent::ReasoningDelta { .. } | AgentEvent::ToolOutput { .. } => true,
        AgentEvent::Subagent { event, .. } => is_delta(event),
        _ => false,
    }
}

#[derive(Debug, thiserror::Error)]
pub enum StoreError {
    #[error("sqlite: {0}")]
    Sqlite(#[from] rusqlite::Error),
    #[error("io: {0}")]
    Io(#[from] std::io::Error),
    #[error("json: {0}")]
    Json(#[from] serde_json::Error),
    #[error("{0} not found")]
    NotFound(String),
}

pub type Result<T> = std::result::Result<T, StoreError>;

/// Schema migrations, applied in order; `PRAGMA user_version` counts how
/// many have run. Append only.
const MIGRATIONS: &[&str] = &[r#"
    CREATE TABLE chats (
        id TEXT PRIMARY KEY,
        created_at INTEGER NOT NULL,
        data TEXT NOT NULL
    );
    -- Ordered by rowid, which upserts keep.
    CREATE TABLE messages (
        id TEXT PRIMARY KEY,
        chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
        status TEXT,
        data TEXT NOT NULL
    );
    CREATE INDEX messages_by_chat ON messages(chat_id);
    CREATE INDEX messages_by_status ON messages(status);
"#, r#"
    -- A turn's checkpoint, by its reply; `data` is the engine's.
    CREATE TABLE checkpoints (
        message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
        chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
        data TEXT NOT NULL
    );
    CREATE INDEX checkpoints_by_chat ON checkpoints(chat_id);
"#, r#"
    -- Epoch millis of the reply, so old ones are found without reading it.
    ALTER TABLE checkpoints ADD COLUMN created_at INTEGER NOT NULL DEFAULT 0;
    UPDATE checkpoints SET created_at =
        (SELECT json_extract(m.data, '$.createdAt') FROM messages m WHERE m.id = message_id);
"#];

pub struct Store {
    /// Every write goes through this one.
    db: Mutex<Connection>,
    /// Reads, on a connection of their own: WAL lets them run beside a write
    /// rather than queue behind the replies being saved.
    reader: Mutex<Connection>,
    journal: Journal,
    dir: PathBuf,
}

/// One turn being recorded: the prompt and the assistant message its events
/// fold into.
pub struct Turn {
    pub chat_id: String,
    /// None for a turn the agent started on its own.
    pub user: Option<Message>,
    pub assistant: Message,
    last_saved: Instant,
    /// Folded changes not yet saved.
    dirty: bool,
}

const DB: &str = "vespcode.db";
/// The database's file name from when VespCode was called Outcode.
const LEGACY_DB: &str = "outcode.db";

/// Finishes moving a data folder from `from` to `dir`, once its files are in
/// `dir`: gives the database today's name, and points the attachment paths
/// kept in messages and journals (absolute ones) at `dir`.
pub fn relocate(dir: &Path, from: &Path) -> Result<()> {
    if dir.join(LEGACY_DB).exists() {
        for suffix in ["", "-wal", "-shm"] {
            let (legacy, db) = (dir.join(format!("{LEGACY_DB}{suffix}")), dir.join(format!("{DB}{suffix}")));
            // A database made here meanwhile gives way, whole.
            match std::fs::remove_file(&db) {
                Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.into()),
                _ => {}
            }
            if legacy.exists() {
                std::fs::rename(legacy, db)?;
            }
        }
    }

    // As a path is written inside JSON, its backslashes doubled; and inside a
    // tool result, itself a string of JSON, doubled again.
    let in_json = |text: &str| -> Result<String> {
        let quoted = serde_json::to_string(text)?;
        Ok(quoted[1..quoted.len() - 1].to_owned())
    };
    let attachments = |dir: &Path| dir.join("attachments").to_string_lossy().into_owned();
    let (mut old, mut new) = (attachments(from), attachments(dir));
    let mut swaps = Vec::new();
    for _ in 0..2 {
        (old, new) = (in_json(&old)?, in_json(&new)?);
        swaps.push((old.clone(), new.clone()));
    }
    swaps.dedup();

    if dir.join(DB).exists() {
        let db = Connection::open(dir.join(DB))?;
        for (old, new) in &swaps {
            db.execute(
                "UPDATE messages SET data = replace(data, ?1, ?2) WHERE instr(data, ?1) > 0",
                params![old, new],
            )?;
        }
    }
    let journals = match std::fs::read_dir(dir.join("journals")) {
        Ok(journals) => journals,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(e.into()),
    };
    for entry in journals {
        let path = entry?.path();
        if path.extension().is_none_or(|e| e != "jsonl") {
            continue;
        }
        // A line torn by a crash needn't be UTF-8; the rest is kept as it is.
        let bytes = std::fs::read(&path)?;
        let text = String::from_utf8_lossy(&bytes);
        if swaps.iter().any(|(old, _)| text.contains(old)) {
            let moved = swaps.iter().fold(text.into_owned(), |text, (old, new)| text.replace(old, new));
            std::fs::write(&path, moved)?;
        }
    }
    Ok(())
}

impl Store {
    pub fn open(dir: impl AsRef<Path>) -> Result<Self> {
        let dir = dir.as_ref();
        std::fs::create_dir_all(dir)?;
        let db = Connection::open(dir.join(DB))?;
        db.pragma_update(None, "journal_mode", "WAL")?;
        // Synced at checkpoints, not every commit: in WAL a crash can only
        // lose the last writes, never corrupt the file, and the journals
        // have those writes.
        db.pragma_update(None, "synchronous", "NORMAL")?;
        db.pragma_update(None, "foreign_keys", true)?;
        migrate(&db)?;
        let reader = Connection::open(dir.join(DB))?;
        reader.pragma_update(None, "query_only", true)?;
        Ok(Self {
            db: Mutex::new(db),
            reader: Mutex::new(reader),
            journal: Journal::open(dir.join("journals"))?,
            dir: dir.to_owned(),
        })
    }

    fn db(&self) -> MutexGuard<'_, Connection> {
        lock(&self.db)
    }

    fn reader(&self) -> MutexGuard<'_, Connection> {
        lock(&self.reader)
    }

    // Chats

    pub fn create_chat(&self, cwd: impl Into<String>, config: ChatConfig) -> Result<Chat> {
        let chat = Chat {
            id: new_id(),
            title: None,
            cwd: cwd.into(),
            config,
            session_id: None,
            archived: false,
            pinned_at: None,
            created_at: now_ms(),
            last_message_at: None,
            worktree: None,
            handoffs: Vec::new(),
            parent_chat_id: None,
            context: None,
        };
        self.save_chat(&chat)?;
        Ok(chat)
    }

    pub fn save_chat(&self, chat: &Chat) -> Result<()> {
        self.db().execute(
            "INSERT INTO chats (id, created_at, data) VALUES (?1, ?2, ?3)
             ON CONFLICT(id) DO UPDATE SET data = excluded.data",
            params![chat.id, chat.created_at, serde_json::to_string(chat)?],
        )?;
        Ok(())
    }

    pub fn chat(&self, id: &str) -> Result<Option<Chat>> {
        query_one(&self.reader(), "SELECT data FROM chats WHERE id = ?1", id)
    }

    /// Most recently active first.
    pub fn chats(&self) -> Result<Vec<Chat>> {
        let mut chats: Vec<Chat> = query_json(&self.reader(), "SELECT data FROM chats", [])?;
        chats.sort_by_key(|c| std::cmp::Reverse(c.last_message_at.unwrap_or(c.created_at)));
        Ok(chats)
    }

    /// Deletes the chat with its messages and journal.
    pub fn delete_chat(&self, id: &str) -> Result<()> {
        self.db().execute("DELETE FROM chats WHERE id = ?1", [id])?;
        self.journal.delete(id)?;
        Ok(())
    }

    /// Applies `update` to the chat and saves it if that changed anything.
    /// Returns the chat as saved.
    pub fn update_chat(&self, id: &str, update: impl FnOnce(&mut Chat)) -> Result<Chat> {
        let mut chat = self
            .chat(id)?
            .ok_or_else(|| StoreError::NotFound(format!("chat {id}")))?;
        let before = chat.clone();
        update(&mut chat);
        if chat != before {
            self.save_chat(&chat)?;
        }
        Ok(chat)
    }

    // Messages

    /// Oldest first.
    pub fn messages(&self, chat_id: &str) -> Result<Vec<Message>> {
        query_json(
            &self.reader(),
            "SELECT data FROM messages WHERE chat_id = ?1 ORDER BY rowid",
            [chat_id],
        )
    }

    /// Copies `messages` to the end of `chat_id`'s, in order, under new ids;
    /// all of them or none. Returns the copies.
    pub fn copy_messages(&self, chat_id: &str, messages: &[Message]) -> Result<Vec<Message>> {
        let copies: Vec<Message> = messages
            .iter()
            .map(|m| Message { id: new_id(), ..m.clone() })
            .collect();
        let mut db = self.db();
        let tx = db.transaction()?;
        for message in &copies {
            upsert_message(&tx, chat_id, message)?;
        }
        tx.commit()?;
        Ok(copies)
    }

    /// Deletes a turn's messages, and its checkpoint with them. Its journal
    /// lines stay.
    pub fn delete_turn(&self, turn: &Turn) -> Result<()> {
        let mut db = self.db();
        let tx = db.transaction()?;
        for message in turn.user.iter().chain([&turn.assistant]) {
            tx.execute("DELETE FROM messages WHERE id = ?1", [&message.id])?;
        }
        tx.commit()?;
        Ok(())
    }

    fn save_message(&self, chat_id: &str, message: &Message) -> Result<()> {
        upsert_message(&self.db(), chat_id, message)
    }

    // Turns

    /// Saves the prompt (and the files sent with it) as a user message and an
    /// empty streaming assistant message for the reply; the chat is marked
    /// active (and unarchived). Without a prompt only the reply is started:
    /// a turn the agent began on its own.
    pub fn start_turn(
        &self,
        chat_id: &str,
        prompt: Option<&str>,
        attachments: Vec<Attachment>,
    ) -> Result<(Turn, Chat)> {
        let now = now_ms();
        let user = prompt.map(|prompt| Message {
            id: new_id(),
            role: MessageRole::User,
            parts: vec![MessagePart::Text {
                id: "t0".into(),
                text: prompt.to_owned(),
            }],
            attachments,
            created_at: now,
            status: None,
            duration_ms: None,
        });
        let assistant = Message {
            id: new_id(),
            role: MessageRole::Assistant,
            parts: Vec::new(),
            attachments: Vec::new(),
            created_at: now,
            status: Some(MessageStatus::Streaming),
            duration_ms: None,
        };
        let chat = self.update_chat(chat_id, |chat| {
            chat.last_message_at = Some(now);
            // New work brings an archived chat back.
            chat.archived = false;
        })?;
        if let Some(user) = &user {
            self.save_message(chat_id, user)?;
        }
        self.save_message(chat_id, &assistant)?;
        let turn = Turn {
            chat_id: chat_id.to_owned(),
            user,
            assistant,
            last_saved: Instant::now(),
            dirty: false,
        };
        Ok((turn, chat))
    }

    // Checkpoints

    /// Saves what's kept of the turn `message_id` replies in; a saved one
    /// keeps its place.
    pub fn save_checkpoint(&self, chat_id: &str, message_id: &str, data: &impl serde::Serialize) -> Result<()> {
        self.db().execute(
            "INSERT INTO checkpoints (message_id, chat_id, data, created_at)
             VALUES (?1, ?2, ?3, (SELECT json_extract(data, '$.createdAt') FROM messages WHERE id = ?1))
             ON CONFLICT(message_id) DO UPDATE SET data = excluded.data",
            params![message_id, chat_id, serde_json::to_string(data)?],
        )?;
        Ok(())
    }

    /// The chat's, with the replies they're of, oldest first.
    pub fn checkpoints<T: serde::de::DeserializeOwned>(&self, chat_id: &str) -> Result<Vec<(String, T)>> {
        let db = self.reader();
        let mut statement = db.prepare("SELECT message_id, data FROM checkpoints WHERE chat_id = ?1 ORDER BY rowid")?;
        let rows = statement.query_map([chat_id], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))?;
        rows.map(|row| {
            let (message_id, data) = row?;
            Ok((message_id, serde_json::from_str(&data)?))
        })
        .collect()
    }

    /// Deletes those of replies started before `before` (epoch millis), but
    /// for each chat's latest. Returns what was deleted.
    pub fn prune_checkpoints<T: serde::de::DeserializeOwned>(&self, before: i64) -> Result<Vec<T>> {
        query_json(
            &self.db(),
            "DELETE FROM checkpoints WHERE created_at < ?1
             AND rowid NOT IN (SELECT MAX(rowid) FROM checkpoints GROUP BY chat_id) RETURNING data",
            [before],
        )
    }

    /// Every chat's.
    pub fn all_checkpoints<T: serde::de::DeserializeOwned>(&self) -> Result<Vec<T>> {
        query_json(&self.reader(), "SELECT data FROM checkpoints", [])
    }

    // Attachments

    /// Keeps a copy of a file sent with a prompt, named `name`, under the
    /// data folder's `attachments/`.
    pub fn save_attachment(&self, name: &str, bytes: &[u8]) -> Result<Attachment> {
        let name = safe_file_name(name);
        let dir = self.dir.join("attachments").join(new_id());
        std::fs::create_dir_all(&dir)?;
        let path = dir.join(&name);
        std::fs::write(&path, bytes)?;
        Ok(Attachment {
            path: path.to_string_lossy().into_owned(),
            mime_type: mime_type(&name, bytes).into(),
            name,
            size: bytes.len() as u64,
        })
    }

    /// Whether `path` is one of the copies [`Store::save_attachment`] keeps.
    pub fn is_attachment(&self, path: &Path) -> bool {
        let root = self.dir.join("attachments");
        match (path.canonicalize(), root.canonicalize()) {
            (Ok(path), Ok(root)) => path.starts_with(root),
            _ => false,
        }
    }

    /// Journals `event` and folds it into the turn's assistant message.
    /// Returns the chat when the event changed it (a new session id, the
    /// turn's end).
    pub fn record(&self, turn: &mut Turn, event: &AgentEvent) -> Result<Option<Chat>> {
        let now = now_ms();
        self.journal
            .append(&turn.chat_id, &turn.assistant.id, now, event)?;
        fold_event(&mut turn.assistant.parts, event);
        stamp_event(&mut turn.assistant.parts, event, now);
        turn.dirty = true;

        let chat = match event {
            AgentEvent::SessionStarted { session_id } => {
                let before = self.chat(&turn.chat_id)?;
                let chat = self.update_chat(&turn.chat_id, |chat| {
                    chat.session_id = Some(session_id.clone())
                })?;
                (before.as_ref() != Some(&chat)).then_some(chat)
            }
            AgentEvent::Done { status } => {
                turn.assistant.status = Some(match status {
                    DoneStatus::Interrupted => MessageStatus::Aborted,
                    DoneStatus::Completed | DoneStatus::Errored => MessageStatus::Complete,
                });
                turn.assistant.duration_ms = Some(now - turn.assistant.created_at);
                Some(self.update_chat(&turn.chat_id, |chat| chat.last_message_at = Some(now))?)
            }
            _ => None,
        };

        if !is_delta(event) || turn.last_saved.elapsed() >= SAVE_INTERVAL {
            self.flush(turn)?;
        }
        Ok(chat)
    }

    /// Saves the assistant message if it has unsaved changes.
    pub fn flush(&self, turn: &mut Turn) -> Result<()> {
        if turn.dirty {
            self.save_message(&turn.chat_id, &turn.assistant)?;
            turn.dirty = false;
            turn.last_saved = Instant::now();
        }
        Ok(())
    }

    // Recovery

    /// Run once at boot, before any run starts. Closes every turn that was
    /// streaming when VespCode stopped: its message is rebuilt from the
    /// journal, ended with an error, and the journal capped with a `Done`.
    /// Returns the ids of the messages it closed.
    pub fn recover(&self) -> Result<Vec<String>> {
        let streaming: Vec<(String, String)> = {
            let db = self.db();
            let mut statement =
                db.prepare("SELECT chat_id, data FROM messages WHERE status = 'streaming'")?;
            statement
                .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
                .collect::<rusqlite::Result<_>>()?
        };
        let mut closed = Vec::new();
        for (chat_id, data) in streaming {
            let mut message: Message = serde_json::from_str(&data)?;
            let lines: Vec<JournalLine> = self
                .journal
                .read(&chat_id)?
                .into_iter()
                .filter(|l| l.message_id == message.id)
                .collect();
            // The journal has every event; the saved message may lag it.
            if !lines.is_empty() {
                message.parts.clear();
                for line in &lines {
                    fold_event(&mut message.parts, &line.event);
                }
            }
            let ended = lines.last().map_or(message.created_at, |l| l.at);
            let now = now_ms();
            for event in [
                AgentEvent::Error {
                    message: "VespCode closed while this turn was running.".into(),
                },
                AgentEvent::Done {
                    status: DoneStatus::Interrupted,
                },
            ] {
                self.journal.append(&chat_id, &message.id, now, &event)?;
                fold_event(&mut message.parts, &event);
            }
            message.status = Some(MessageStatus::Aborted);
            message.duration_ms = Some(ended - message.created_at);
            self.save_message(&chat_id, &message)?;
            closed.push(message.id);
        }
        Ok(closed)
    }
}

fn migrate(db: &Connection) -> Result<()> {
    let applied: i64 = db.pragma_query_value(None, "user_version", |row| row.get(0))?;
    for (version, sql) in MIGRATIONS.iter().enumerate().skip(applied as usize) {
        db.execute_batch(&format!(
            "BEGIN; {sql} PRAGMA user_version = {}; COMMIT;",
            version + 1
        ))?;
    }
    Ok(())
}

fn query_json<T: serde::de::DeserializeOwned>(
    db: &Connection,
    sql: &str,
    params: impl rusqlite::Params,
) -> Result<Vec<T>> {
    let mut statement = db.prepare(sql)?;
    let rows = statement.query_map(params, |row| row.get::<_, String>(0))?;
    let mut out = Vec::new();
    for data in rows {
        out.push(serde_json::from_str(&data?)?);
    }
    Ok(out)
}

/// The row `sql` finds by `id`, read from its JSON `data`.
fn query_one<T: serde::de::DeserializeOwned>(
    db: &Connection,
    sql: &str,
    id: &str,
) -> Result<Option<T>> {
    db.query_row(sql, [id], |row| row.get::<_, String>(0))
        .optional()?
        .map(|data| serde_json::from_str(&data).map_err(Into::into))
        .transpose()
}

/// Saves `message` as one of `chat_id`'s; an existing row keeps its place.
fn upsert_message(db: &Connection, chat_id: &str, message: &Message) -> Result<()> {
    let status = message.status.map(status_text).transpose()?;
    db.execute(
        "INSERT INTO messages (id, chat_id, status, data) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(id) DO UPDATE SET status = excluded.status, data = excluded.data",
        params![message.id, chat_id, status, serde_json::to_string(message)?],
    )?;
    Ok(())
}

/// A status as its query column holds it: its JSON string.
fn status_text(status: impl serde::Serialize) -> Result<String> {
    Ok(serde_json::to_value(status)?
        .as_str()
        .unwrap_or_default()
        .to_owned())
}

/// Locks `mutex`, carrying on past a panic in another holder.
pub(crate) fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// `name` as a file name that is safe to create: no folders, no characters
/// Windows refuses, never empty.
fn safe_file_name(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or_default();
    let cleaned: String = base
        .chars()
        .map(|c| if c.is_control() || r#"<>:"|?*"#.contains(c) { '_' } else { c })
        .collect();
    let cleaned = cleaned.trim().trim_matches('.');
    if cleaned.is_empty() { "file".into() } else { cleaned.chars().take(120).collect() }
}

/// A file's media type: by content for images, else by extension.
fn mime_type(name: &str, bytes: &[u8]) -> &'static str {
    match bytes {
        [0x89, b'P', b'N', b'G', ..] => return "image/png",
        [0xFF, 0xD8, 0xFF, ..] => return "image/jpeg",
        [b'G', b'I', b'F', b'8', ..] => return "image/gif",
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => return "image/webp",
        _ => {}
    }
    let ext = name.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase()).unwrap_or_default();
    match ext.as_str() {
        "svg" => "image/svg+xml",
        "pdf" => "application/pdf",
        "json" => "application/json",
        "md" | "markdown" => "text/markdown",
        "html" | "htm" => "text/html",
        "csv" => "text/csv",
        "txt" | "log" | "rs" | "ts" | "tsx" | "js" | "jsx" | "py" | "toml" | "yaml" | "yml" | "css" | "go"
        | "java" | "c" | "h" | "cpp" | "sh" | "ps1" | "sql" | "xml" => "text/plain",
        _ if std::str::from_utf8(&bytes[..bytes.len().min(4096)]).is_ok() => "text/plain",
        _ => "application/octet-stream",
    }
}

pub fn new_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

pub fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}

#[cfg(test)]
mod tests {
    use super::*;
    use vespcode_proto::ToolCall;

    fn store() -> (tempfile::TempDir, Store) {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        (dir, store)
    }

    fn text(t: &str) -> AgentEvent {
        AgentEvent::TextDelta { text: t.into() }
    }

    #[test]
    fn chats_round_trip_and_sort_by_activity() {
        let (_dir, store) = store();
        let a = store.create_chat("/a", ChatConfig::default()).unwrap();
        let mut b = store.create_chat("/b", ChatConfig::default()).unwrap();
        b.created_at = a.created_at - 10;
        b.title = Some("B".into());
        store.save_chat(&b).unwrap();
        store.start_turn(&b.id, Some("hi"), Vec::new()).unwrap();

        let chats = store.chats().unwrap();
        assert_eq!(chats[0].id, b.id);
        assert_eq!(chats[0].title.as_deref(), Some("B"));
        assert_eq!(chats[1], a);

        store.delete_chat(&b.id).unwrap();
        assert!(store.chat(&b.id).unwrap().is_none());
        assert!(store.messages(&b.id).unwrap().is_empty());
    }

    #[test]
    fn deltas_wait_for_the_next_save_a_subagents_too() {
        let (_dir, store) = store();
        let chat = store.create_chat("/a", ChatConfig::default()).unwrap();
        let (mut turn, _) = store.start_turn(&chat.id, Some("hi"), Vec::new()).unwrap();
        store.record(&mut turn, &text("a")).unwrap();
        assert!(turn.dirty, "a delta isn't saved right away");
        let nested = AgentEvent::Subagent {
            parent_tool_id: "t1".into(),
            event: Box::new(AgentEvent::Subagent {
                parent_tool_id: "t2".into(),
                event: Box::new(AgentEvent::ReasoningDelta { text: "r".into() }),
            }),
        };
        store.flush(&mut turn).unwrap();
        store.record(&mut turn, &nested).unwrap();
        assert!(turn.dirty, "nor is a subagent's");
        store.record(&mut turn, &AgentEvent::Error { message: "x".into() }).unwrap();
        assert!(!turn.dirty, "anything else is");
    }

    #[test]
    fn a_turn_unarchives_its_chat() {
        let (_dir, store) = store();
        let chat = store.create_chat("/a", ChatConfig::default()).unwrap();
        store.update_chat(&chat.id, |c| c.archived = true).unwrap();
        let (_, chat) = store.start_turn(&chat.id, Some("hi"), Vec::new()).unwrap();
        assert!(!chat.archived);
    }

    #[test]
    fn a_recorded_turn_folds_journals_and_finishes() {
        let (_dir, store) = store();
        let chat = store.create_chat("/a", ChatConfig::default()).unwrap();
        let (mut turn, _) = store.start_turn(&chat.id, Some("hello"), Vec::new()).unwrap();
        let session = AgentEvent::SessionStarted {
            session_id: "s1".into(),
        };
        assert!(store.record(&mut turn, &session).unwrap().is_some());
        // The same session again changes nothing.
        assert!(store.record(&mut turn, &session).unwrap().is_none());
        for event in [
            text("Hi "),
            text("there"),
            AgentEvent::ToolCall {
                id: "t1".into(),
                call: ToolCall::Exec {
                    command: "ls".into(),
                    description: None,
                },
            },
            AgentEvent::Done {
                status: DoneStatus::Completed,
            },
        ] {
            store.record(&mut turn, &event).unwrap();
        }

        let messages = store.messages(&chat.id).unwrap();
        assert_eq!(messages.len(), 2);
        assert_eq!(Some(&messages[0]), turn.user.as_ref());
        assert_eq!(messages[1], turn.assistant);
        assert_eq!(messages[1].status, Some(MessageStatus::Complete));
        assert!(
            matches!(&messages[1].parts[0], MessagePart::Text { text, .. } if text == "Hi there")
        );
        let chat = store.chat(&chat.id).unwrap().unwrap();
        assert_eq!(chat.session_id.as_deref(), Some("s1"));
        assert_eq!(store.journal.read(&chat.id).unwrap().len(), 6);
    }

    #[test]
    fn old_checkpoints_are_pruned_but_for_each_chats_latest() {
        let dir = tempfile::tempdir().unwrap();
        let reply = |id: &str, at: i64| Message {
            id: id.into(),
            role: MessageRole::Assistant,
            parts: Vec::new(),
            attachments: Vec::new(),
            created_at: at,
            status: Some(MessageStatus::Complete),
            duration_ms: None,
        };
        // Saved before checkpoints had a time of their own.
        {
            let db = Connection::open(dir.path().join(DB)).unwrap();
            for sql in &MIGRATIONS[..2] {
                db.execute_batch(sql).unwrap();
            }
            db.pragma_update(None, "user_version", 2).unwrap();
            db.execute("INSERT INTO chats VALUES ('a', 0, '{}')", []).unwrap();
            upsert_message(&db, "a", &reply("a1", 10)).unwrap();
            db.execute("INSERT INTO checkpoints VALUES ('a1', 'a', '1')", []).unwrap();
        }
        let store = Store::open(dir.path()).unwrap();
        for (id, at) in [("a2", 20), ("a3", 90)] {
            store.save_message("a", &reply(id, at)).unwrap();
            store.save_checkpoint("a", id, &at).unwrap();
        }
        // Saved again: still as old as its reply.
        store.save_checkpoint("a", "a2", &21).unwrap();
        // Idle for long: its latest stays.
        store.db().execute("INSERT INTO chats VALUES ('b', 0, '{}')", []).unwrap();
        for (id, at) in [("b1", 10), ("b2", 20)] {
            store.save_message("b", &reply(id, at)).unwrap();
            store.save_checkpoint("b", id, &at).unwrap();
        }

        let mut pruned: Vec<i64> = store.prune_checkpoints(50).unwrap();
        pruned.sort_unstable();
        assert_eq!(pruned, [1, 10, 21]);
        assert_eq!(store.checkpoints::<i64>("a").unwrap(), [("a3".to_owned(), 90)]);
        assert_eq!(store.checkpoints::<i64>("b").unwrap(), [("b2".to_owned(), 20)]);
        assert!(store.prune_checkpoints::<i64>(50).unwrap().is_empty());
    }

    #[test]
    fn recover_rebuilds_an_interrupted_turn_from_its_journal() {
        let dir = tempfile::tempdir().unwrap();
        let (chat_id, message_id) = {
            let store = Store::open(dir.path()).unwrap();
            let chat = store.create_chat("/a", ChatConfig::default()).unwrap();
            let (mut turn, _) = store.start_turn(&chat.id, Some("hello"), Vec::new()).unwrap();
            store.record(&mut turn, &text("partial ")).unwrap();
            // Within the save interval: journaled, not yet saved.
            store.record(&mut turn, &text("reply")).unwrap();
            (chat.id, turn.assistant.id.clone())
            // Dropped without a Done: VespCode "crashed".
        };

        let store = Store::open(dir.path()).unwrap();
        assert_eq!(store.recover().unwrap(), vec![message_id.clone()]);
        let messages = store.messages(&chat_id).unwrap();
        let message = messages.iter().find(|m| m.id == message_id).unwrap();
        assert_eq!(message.status, Some(MessageStatus::Aborted));
        assert!(
            matches!(&message.parts[0], MessagePart::Text { text, .. } if text == "partial reply")
        );
        assert!(matches!(&message.parts[1], MessagePart::Error { .. }));
        // Idempotent: nothing left to recover.
        assert!(store.recover().unwrap().is_empty());
    }

    #[test]
    fn relocate_renames_the_database_and_repoints_attachments() {
        let (old, new) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let (chat_id, name) = {
            let store = Store::open(old.path()).unwrap();
            let chat = store.create_chat("/a", ChatConfig::default()).unwrap();
            let attachment = store.save_attachment("shot.png", b"png").unwrap();
            let shown = AgentEvent::ToolResult {
                id: "t1".into(),
                is_error: false,
                output: Some(serde_json::json!({ "attachment": attachment }).to_string()),
            };
            let (mut turn, _) = store.start_turn(&chat.id, Some("look"), vec![attachment.clone()]).unwrap();
            store.record(&mut turn, &shown).unwrap();
            store.record(&mut turn, &AgentEvent::Done { status: DoneStatus::Completed }).unwrap();
            (chat.id, Path::new(&attachment.path).strip_prefix(old.path()).unwrap().to_owned())
        };
        // The move: every file, the database under its old name.
        for entry in std::fs::read_dir(old.path()).unwrap() {
            let entry = entry.unwrap();
            let name = entry.file_name().to_string_lossy().replace("vespcode.db", LEGACY_DB);
            std::fs::rename(entry.path(), new.path().join(name)).unwrap();
        }

        relocate(new.path(), old.path()).unwrap();

        let store = Store::open(new.path()).unwrap();
        let messages = store.messages(&chat_id).unwrap();
        let moved = new.path().join(name);
        assert_eq!(Path::new(&messages[0].attachments[0].path), moved);
        assert!(store.is_attachment(&moved));
        // The tool result too, in the message and in the journal.
        let old_name = old.path().file_name().unwrap().to_string_lossy().into_owned();
        let journal = std::fs::read_to_string(new.path().join("journals").join(format!("{chat_id}.jsonl"))).unwrap();
        assert!(!journal.contains(&old_name), "{journal}");
        assert!(!serde_json::to_string(&messages).unwrap().contains(&old_name));
        assert!(!new.path().join(LEGACY_DB).exists());
    }
}
