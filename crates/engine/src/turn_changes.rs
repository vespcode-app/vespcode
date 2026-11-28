//! A turn's changes: as a prompt starts a turn, the chat's checkout is
//! snapshotted in the background (in memory, the latest prompted turn only,
//! gone on restart); the turn's changes are that against the checkout now,
//! and undoing them writes it back.

use std::path::PathBuf;

use vespcode_git::{GitError, TreeSnapshot};
use vespcode_proto::{Chat, GitChanges};
use tokio::sync::watch;

use crate::{Engine, EngineError, Result, State};

/// A chat's checkout as a turn found it, snapshotted in the background.
#[derive(Clone)]
pub(crate) enum TurnBase {
    Pending,
    /// None outside a checkout.
    Ready(Option<TreeSnapshot>),
    Failed(String),
}

impl Engine {
    /// Snapshots the chat's checkout in the background as a prompt starts a
    /// turn: what [`Engine::turn_changes`] reads the turn's changes against.
    /// Best-effort, and racing the agent's first edits.
    pub(crate) fn snapshot_turn(&self, state: &mut State, chat: &Chat) {
        let (tx, rx) = watch::channel(TurnBase::Pending);
        state.turn_bases.insert(chat.id.clone(), rx);
        let cwd = PathBuf::from(chat.work_dir());
        let dir = self.shared.hooks.turn_snapshots.clone();
        let chat_id = chat.id.clone();
        tokio::spawn(async move {
            let base = match vespcode_git::snapshot_tree(&cwd, &dir).await {
                Ok(snapshot) => TurnBase::Ready(snapshot),
                Err(error) => {
                    eprintln!("[engine] snapshotting {chat_id}'s turn: {error}");
                    TurnBase::Failed(error.to_string())
                }
            };
            // Nobody listening: a later turn replaced it, or the chat went.
            let _ = tx.send(base);
        });
    }

    /// The checkout as the chat's latest prompted turn found it, once that's
    /// snapshotted. None before a prompt since launch, or outside a checkout.
    async fn turn_base(&self, chat_id: &str) -> Result<Option<TreeSnapshot>> {
        let Some(mut base) = self.state().turn_bases.get(chat_id).cloned() else {
            return Ok(None);
        };
        let Ok(ready) = base.wait_for(|b| !matches!(b, TurnBase::Pending)).await else {
            return Ok(None);
        };
        match &*ready {
            TurnBase::Ready(snapshot) => Ok(snapshot.clone()),
            TurnBase::Pending => Ok(None),
            TurnBase::Failed(error) => Err(GitError::Failed(error.clone()).into()),
        }
    }

    /// What changed in the chat's checkout since its latest prompted turn
    /// started (so far, while it runs; whoever changed it), as a patch. None
    /// before a prompt since launch, or outside a checkout.
    pub async fn turn_changes(&self, chat_id: &str) -> Result<Option<GitChanges>> {
        let Some(turn) = self.turn_base(chat_id).await? else {
            return Ok(None);
        };
        Ok(Some(vespcode_git::turn_changes(&turn).await?))
    }

    /// Undoes what [`Engine::turn_changes`] shows: every file, or only
    /// `paths` (from the checkout's top folder), goes back to how the turn
    /// found it. The agent isn't told. Refused while a turn runs. Returns
    /// the paths put back.
    pub async fn revert_turn(&self, chat_id: &str, paths: Option<Vec<String>>) -> Result<Vec<String>> {
        if self.state().working(chat_id) {
            return Err(EngineError::Busy);
        }
        let Some(turn) = self.turn_base(chat_id).await? else {
            return Err(EngineError::NoTurnSnapshot);
        };
        Ok(vespcode_git::revert_turn(&turn, paths.as_deref()).await?)
    }
}
