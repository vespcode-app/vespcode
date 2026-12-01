//! Turns' checkpoints: the chat's checkout is kept as each turn finds it and
//! as it leaves it (in the background, the first racing the agent's first
//! edits), and saved, so any turn's changes can be shown and the files put
//! back to before any prompt, after a restart too. Only files: the
//! conversation goes on, and its agent is told with its next prompt which
//! were put back.
//!
//! A chat's checkpoints are taken one after another, in the order its turns
//! asked for them ([`CheckpointState::jobs`]).

use std::collections::{BTreeSet, HashMap};
use std::future::Future;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use tokio::sync::watch;
use vespcode_git::{Checkpoint, Restored};
use vespcode_proto::{Chat, GitChanges, Message, MessagesUpdate, RestorePreview, TurnCheckpoint};
use vespcode_store::{Turn, now_ms};

use crate::{Engine, EngineError, Result};

/// How long a turn's checkpoint is kept, but for a chat's latest, in millis.
const MAX_AGE_MS: i64 = 30 * 24 * 60 * 60 * 1000;
/// Files the agent's note names, at most.
const MAX_NOTED: usize = 50;

/// What's saved of a turn, by its reply.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Record {
    /// None for a turn the agent started on its own.
    #[serde(default)]
    prompt_id: Option<String>,
    start: Checkpoint,
    /// None while the turn runs, or when VespCode closed during it: then the
    /// next turn's start stands in, once there is one.
    #[serde(default)]
    end: Option<Checkpoint>,
    #[serde(default)]
    files: u32,
    #[serde(default)]
    additions: u32,
    #[serde(default)]
    deletions: u32,
    /// The checkout was put back to before it.
    #[serde(default)]
    undone: bool,
    /// Files of it put back one by one: no longer among its changes.
    #[serde(default)]
    undone_paths: Vec<String>,
}

/// A chat's records, with the replies they're of, oldest first.
type Records = Vec<(String, Record)>;

#[derive(Default)]
pub(crate) struct CheckpointState {
    /// Each chat's latest checkpoint being taken: true once it's done.
    jobs: HashMap<String, watch::Receiver<bool>>,
    /// Each chat's latest restore, while it can be taken back: until its next turn.
    restores: HashMap<String, Undo>,
    /// Files put back that the chat's agent hasn't been told of.
    untold: HashMap<String, BTreeSet<String>>,
}

/// What takes a restore back.
struct Undo {
    restored: Restored,
    /// Every record's marks before it.
    marks: HashMap<String, (bool, Vec<String>)>,
}

impl CheckpointState {
    pub(crate) fn forget(&mut self, chat_id: &str) {
        self.jobs.remove(chat_id);
        self.restores.remove(chat_id);
        self.untold.remove(chat_id);
    }

    /// Runs `job` once the chat's earlier ones are done.
    fn queue(&mut self, chat_id: &str, job: impl Future<Output = ()> + Send + 'static) {
        let (done, next) = watch::channel(false);
        let earlier = self.jobs.insert(chat_id.to_owned(), next);
        tokio::spawn(async move {
            if let Some(mut earlier) = earlier {
                let _ = earlier.wait_for(|done| *done).await;
            }
            job.await;
            let _ = done.send(true);
        });
    }

    /// Tells the agent what was put back since its last turn. Never with a
    /// slash command, which must stay at the start: it waits for a prompt.
    pub(crate) fn restored_note(&self, chat_id: &str, prompt: &str) -> Option<String> {
        let paths = self.untold.get(chat_id).filter(|p| !p.is_empty())?;
        if prompt.trim_start().starts_with('/') {
            return None;
        }
        let mut files = paths.iter().take(MAX_NOTED).cloned().collect::<Vec<_>>().join(", ");
        if paths.len() > MAX_NOTED {
            files += &format!(" and {} more", paths.len() - MAX_NOTED);
        }
        Some(format!(
            "[Note from VespCode, not the user: since your last turn the user put these files back to how they were \
             at an earlier point, so your later changes to them are gone (files you added may be deleted): {files}. \
             Read them again before relying on them, and don't redo the changes unless asked.]"
        ))
    }

    /// The note went out.
    pub(crate) fn told(&mut self, chat_id: &str) {
        self.untold.remove(chat_id);
    }
}

impl Engine {
    /// Keeps the chat's checkout as `turn` finds it, in the background.
    pub(crate) fn begin_checkpoint(&self, state: &mut CheckpointState, chat: &Chat, turn: &Turn) {
        state.restores.remove(&chat.id);
        let engine = self.clone();
        let chat_id = chat.id.clone();
        let cwd = PathBuf::from(chat.work_dir());
        let message_id = turn.assistant.id.clone();
        let prompt_id = turn.user.as_ref().map(|m| m.id.clone());
        state.queue(&chat.id, async move {
            if let Err(error) = engine.take_start(&chat_id, cwd, message_id, prompt_id).await {
                eprintln!("[engine] checkpoint of {chat_id}: {error}");
            }
        });
    }

    /// Keeps the chat's checkout as the turn `message_id` left it, in the
    /// background; nothing when its start wasn't kept.
    pub(crate) fn end_checkpoint(&self, state: &mut CheckpointState, chat_id: &str, message_id: &str) {
        let engine = self.clone();
        let (chat_id, message_id) = (chat_id.to_owned(), message_id.to_owned());
        state.queue(&chat_id.clone(), async move {
            if let Err(error) = engine.take_end(&chat_id, &message_id).await {
                eprintln!("[engine] checkpoint of {chat_id}: {error}");
            }
        });
    }

    async fn take_start(
        &self,
        chat_id: &str,
        cwd: PathBuf,
        message_id: String,
        prompt_id: Option<String>,
    ) -> Result<()> {
        let last = self.records(chat_id)?.pop();
        // A turn the agent started on its own goes on from its last: what its
        // background work changed in between is its own.
        let carried = last
            .as_ref()
            .filter(|(_, last)| prompt_id.is_none() && !last.undone && last.undone_paths.is_empty())
            .and_then(|(_, last)| last.end.clone());
        let start = match carried {
            Some(end) => end,
            None => match self.shared.checkpoints.take(&cwd).await? {
                Some(start) => start,
                None => return Ok(()),
            },
        };
        if let Some((id, mut last)) = last
            && last.end.is_none()
            && last.start.root() == start.root()
        {
            self.finish(&mut last, start.clone()).await?;
            self.store().save_checkpoint(chat_id, &id, &last)?;
        }
        let record = Record {
            prompt_id,
            start,
            end: None,
            files: 0,
            additions: 0,
            deletions: 0,
            undone: false,
            undone_paths: Vec::new(),
        };
        self.store().save_checkpoint(chat_id, &message_id, &record)?;
        self.publish_checkpoints(chat_id);
        Ok(())
    }

    async fn take_end(&self, chat_id: &str, message_id: &str) -> Result<()> {
        let Some((_, mut record)) = self.records(chat_id)?.into_iter().find(|(id, _)| id == message_id) else {
            return Ok(());
        };
        let end = self.shared.checkpoints.take_after(&record.start).await?;
        self.finish(&mut record, end).await?;
        self.store().save_checkpoint(chat_id, message_id, &record)?;
        self.publish_checkpoints(chat_id);
        Ok(())
    }

    /// The turn ended at `end`.
    async fn finish(&self, record: &mut Record, end: Checkpoint) -> Result<()> {
        record.end = Some(end);
        self.count(record).await
    }

    /// Counts what an ended turn changed.
    async fn count(&self, record: &mut Record) -> Result<()> {
        if let Some(end) = &record.end {
            let stats = self.shared.checkpoints.stats(&record.start, end, &record.undone_paths).await?;
            record.files = stats.files;
            record.additions = stats.additions;
            record.deletions = stats.deletions;
        }
        Ok(())
    }

    fn records(&self, chat_id: &str) -> Result<Records> {
        Ok(self.store().checkpoints(chat_id)?)
    }

    /// The chat's records, once every checkpoint asked for is taken.
    async fn settled_records(&self, chat_id: &str) -> Result<Records> {
        let job = self.state().checkpoints.jobs.get(chat_id).cloned();
        if let Some(mut job) = job {
            // An error: it died with its job, so there's nothing to wait on.
            let _ = job.wait_for(|done| *done).await;
        }
        self.records(chat_id)
    }

    /// The chat's checkpoints, as its watchers hear of them.
    pub(crate) fn turn_checkpoints(&self, chat_id: &str) -> Vec<TurnCheckpoint> {
        let records = self.records(chat_id).unwrap_or_else(|error| {
            eprintln!("[engine] checkpoints of {chat_id}: {error}");
            Vec::new()
        });
        records
            .into_iter()
            .map(|(message_id, record)| TurnCheckpoint {
                message_id,
                prompt_id: record.prompt_id,
                files: record.files,
                additions: record.additions,
                deletions: record.deletions,
                undone: record.undone,
            })
            .collect()
    }

    fn publish_checkpoints(&self, chat_id: &str) {
        let mut state = self.state();
        let checkpoints = self.turn_checkpoints(chat_id);
        state.watchers.messages(chat_id, MessagesUpdate::Checkpoints { checkpoints });
    }

    /// What a turn changed in the chat's checkout (so far, while it runs;
    /// whoever changed it), as a patch: the one `message_id` replies in, else
    /// the latest. None when no checkpoint of it was kept.
    pub async fn turn_changes(&self, chat_id: &str, message_id: Option<&str>) -> Result<Option<GitChanges>> {
        let records = self.settled_records(chat_id).await?;
        let record = match message_id {
            Some(id) => records.into_iter().find(|(reply, _)| reply == id),
            None => records.into_iter().next_back(),
        };
        let Some((_, record)) = record else {
            return Ok(None);
        };
        let end = self.end_of(&record).await?;
        Ok(Some(self.shared.checkpoints.diff(&record.start, &end, &record.undone_paths).await?))
    }

    /// Where the turn ended; the checkout now, while it hasn't.
    async fn end_of(&self, record: &Record) -> Result<Checkpoint> {
        Ok(match &record.end {
            Some(end) => end.clone(),
            None => self.shared.checkpoints.take_after(&record.start).await?,
        })
    }

    /// Undoes the chat's latest turn: every file it changed, or only `paths`
    /// (from the checkout's top folder), goes back to how the turn found it.
    /// Returns the paths put back.
    pub async fn revert_turn(&self, chat_id: &str, paths: Option<Vec<String>>) -> Result<Vec<String>> {
        let records = self.settled_records(chat_id).await?;
        let Some((id, mut record)) = records.last().cloned().filter(|(_, r)| !r.undone) else {
            return Err(EngineError::NoCheckpoint);
        };
        self.folder_is_idle(chat_id, &record.start)?;
        let end = self.end_of(&record).await?;
        let checkpoints = &self.shared.checkpoints;
        let mut wanted = checkpoints.changed_paths(&record.start, &end, &record.undone_paths).await?;
        if let Some(paths) = &paths {
            wanted.retain(|p| paths.contains(p));
        }
        let restored = checkpoints.restore(&record.start, Some(&wanted)).await?;
        match paths {
            Some(_) => {
                record.undone_paths.extend(wanted);
                self.count(&mut record).await?;
            }
            None => record.undone = true,
        }
        self.restored(chat_id, &records, restored, vec![(id, record)])
    }

    /// What [`Engine::restore_checkpoint`] would do.
    pub async fn preview_restore(&self, chat_id: &str, prompt_id: &str) -> Result<RestorePreview> {
        let records = self.settled_records(chat_id).await?;
        let start = &records[position(&records, prompt_id)?].1.start;
        let checkpoints = &self.shared.checkpoints;
        Ok(RestorePreview {
            changes: checkpoints.preview(start).await?,
            branch: start.branch().map(str::to_owned),
            branch_now: checkpoints.branch_now(start).await?,
        })
    }

    /// Puts the chat's checkout back to how the prompt `prompt_id` found it:
    /// every file, whoever changed it since. That turn and those after it
    /// count as undone, and those before it as not. Returns the paths put
    /// back.
    pub async fn restore_checkpoint(&self, chat_id: &str, prompt_id: &str) -> Result<Vec<String>> {
        let records = self.settled_records(chat_id).await?;
        let at = position(&records, prompt_id)?;
        let start = &records[at].1.start;
        self.folder_is_idle(chat_id, start)?;
        let restored = self.shared.checkpoints.restore(start, None).await?;
        let changed = records
            .iter()
            .enumerate()
            .filter(|(i, (_, record))| record.undone != (*i >= at))
            .map(|(_, (id, record))| {
                let undone = !record.undone;
                (id.clone(), Record { undone, ..record.clone() })
            })
            .collect();
        self.restored(chat_id, &records, restored, changed)
    }

    /// Takes the chat's latest restore (or undo) back, while no turn came
    /// since: the files it touched go back to how it found them. Returns
    /// the paths put back.
    pub async fn undo_restore(&self, chat_id: &str) -> Result<Vec<String>> {
        let records = self.settled_records(chat_id).await?;
        let (before, paths) = match self.state().checkpoints.restores.get(chat_id) {
            Some(undo) => (undo.restored.before.clone(), undo.restored.paths.clone()),
            None => return Err(EngineError::NoCheckpoint),
        };
        self.folder_is_idle(chat_id, &before)?;
        let restored = self.shared.checkpoints.restore(&before, Some(&paths)).await?;
        let undo = {
            let mut state = self.state();
            if let Some(untold) = state.checkpoints.untold.get_mut(chat_id) {
                untold.retain(|p| !paths.contains(p));
            }
            state.checkpoints.restores.remove(chat_id)
        };
        for (id, mut record) in records {
            let Some((undone, undone_paths)) = undo.as_ref().and_then(|u| u.marks.get(&id)) else {
                continue;
            };
            if record.undone == *undone && record.undone_paths == *undone_paths {
                continue;
            }
            record.undone = *undone;
            record.undone_paths = undone_paths.clone();
            self.count(&mut record).await?;
            self.store().save_checkpoint(chat_id, &id, &record)?;
        }
        self.publish_checkpoints(chat_id);
        Ok(restored.paths)
    }

    /// Files were put back: saves what became of the records, keeps the way
    /// back and has the agent told.
    fn restored(&self, chat_id: &str, before: &Records, restored: Restored, changed: Records) -> Result<Vec<String>> {
        for (id, record) in &changed {
            self.store().save_checkpoint(chat_id, id, record)?;
        }
        let paths = restored.paths.clone();
        {
            let mut state = self.state();
            let checkpoints = &mut state.checkpoints;
            checkpoints.untold.entry(chat_id.to_owned()).or_default().extend(paths.iter().cloned());
            let marks = before
                .iter()
                .map(|(id, r)| (id.clone(), (r.undone, r.undone_paths.clone())))
                .collect();
            checkpoints.restores.insert(chat_id.to_owned(), Undo { restored, marks });
        }
        self.publish_checkpoints(chat_id);
        Ok(paths)
    }

    /// No turn is running in the checkout `checkpoint` is of: an agent's
    /// edits would land on top of files half put back.
    fn folder_is_idle(&self, chat_id: &str, checkpoint: &Checkpoint) -> Result<()> {
        let working: Vec<String> = {
            let state = self.state();
            let live = state.runs.iter().filter(|(_, live)| live.turn.is_some());
            live.map(|(id, _)| id.clone()).collect()
        };
        if working.iter().any(|id| id == chat_id) {
            return Err(EngineError::Busy);
        }
        for id in working {
            let records = self.records(&id)?;
            if records.last().is_some_and(|(_, r)| r.start.root() == checkpoint.root()) {
                return Err(EngineError::FolderBusy);
            }
        }
        Ok(())
    }

    /// A fork's turns keep their checkpoints: `copies` are `messages`, in
    /// order, under the fork's ids. Best-effort.
    pub(crate) async fn copy_checkpoints(&self, from: &str, to: &str, messages: &[Message], copies: &[Message]) {
        let ids: HashMap<&str, &str> = messages.iter().map(|m| m.id.as_str()).zip(copies.iter().map(|m| m.id.as_str())).collect();
        let copied = self.settled_records(from).await.and_then(|records| {
            for (id, mut record) in records {
                let Some(id) = ids.get(id.as_str()).filter(|_| record.end.is_some()) else {
                    continue;
                };
                record.prompt_id = record.prompt_id.and_then(|p| ids.get(p.as_str()).map(|p| (*p).to_owned()));
                self.store().save_checkpoint(to, id, &record)?;
            }
            Ok(())
        });
        if let Err(error) = copied {
            eprintln!("[engine] copying {from}'s checkpoints: {error}");
        }
    }

    /// The chat's being deleted: its checkpoints' files go with a later
    /// launch's sweep. Best-effort.
    pub(crate) fn drop_checkpoints(&self, chat_id: &str) {
        match self.records(chat_id) {
            Ok(records) => {
                let records: Vec<Record> = records.into_iter().map(|(_, record)| record).collect();
                self.shared.checkpoints.mark_stale(checkpoints_of(&records));
            }
            Err(error) => eprintln!("[engine] checkpoints of {chat_id}: {error}"),
        }
    }

    /// Drops old checkpoints, and (in the background) the files none needs
    /// any more. For the start of a launch.
    pub(crate) fn sweep_checkpoints(&self) {
        match self.store().prune_checkpoints::<Record>(now_ms() - MAX_AGE_MS) {
            Ok(pruned) => self.shared.checkpoints.mark_stale(checkpoints_of(&pruned)),
            Err(error) => eprintln!("[engine] dropping old checkpoints: {error}"),
        }
        let engine = self.clone();
        std::thread::spawn(move || match engine.store().all_checkpoints::<Record>() {
            Ok(records) => {
                let live: Vec<Checkpoint> = checkpoints_of(&records).cloned().collect();
                engine.shared.checkpoints.sweep(&live);
            }
            // Not knowing what's wanted, all of it is.
            Err(error) => eprintln!("[engine] reading checkpoints: {error}"),
        });
    }
}

fn checkpoints_of(records: &[Record]) -> impl Iterator<Item = &Checkpoint> {
    records.iter().flat_map(|r| std::iter::once(&r.start).chain(&r.end))
}

/// Where the turn `prompt_id` started is among `records`.
fn position(records: &Records, prompt_id: &str) -> Result<usize> {
    records
        .iter()
        .position(|(_, r)| r.prompt_id.as_deref() == Some(prompt_id))
        .ok_or(EngineError::NoCheckpoint)
}
