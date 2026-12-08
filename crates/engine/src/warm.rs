//! Runs started ahead of their first prompt ([`Harness::warm`]), so the
//! agent's CLI has booted by the time one is sent: the composer asks for one
//! as the user types.
//!
//! - A chat's ([`Engine::warm`]): its live run, with no turn yet; its next
//!   prompt goes to it as to any live run.
//! - The new-chat view's ([`Engine::warm_new`]): a spare run in a folder on a
//!   config, nobody's yet. The chat that view's prompt makes takes it when
//!   it starts there on a config the run can switch to in place (access and
//!   plan mode), and gives it VespCode's MCP server then: the server's
//!   environment names its chat.
//!
//! Either closes once it has gone [`LEASE`] with no prompt; each call renews
//! it.
//!
//! [`Harness::warm`]: vespcode_harness::Harness::warm

use std::collections::HashMap;
use std::path::Path;
use std::time::Duration;

use vespcode_harness::Run;
use vespcode_proto::{ChatConfig, RunRequest};
use tokio::time::Instant;

use crate::{Engine, Result, lock};

/// How long a warm run waits for a prompt.
pub(crate) const LEASE: Duration = Duration::from_secs(120);

#[derive(Default)]
pub(crate) struct WarmState {
    /// Chats' warm runs (live, no turn yet): the run's id and when it lapses.
    pub(crate) leases: HashMap<String, (u64, Instant)>,
    /// The new-chat view's.
    pub(crate) spare: Option<Spare>,
}

pub(crate) struct Spare {
    /// Tells it from a later spare, for its lapse timer.
    id: u64,
    cwd: String,
    config: ChatConfig,
    /// Its events wait in the channel for the chat that takes it.
    run: Run,
    until: Instant,
}

impl Spare {
    fn fits(&self, cwd: &str, config: &ChatConfig) -> bool {
        self.cwd == cwd && self.config.same_launch(config)
    }
}

impl WarmState {
    /// The spare, when `request` (a new session's) fits it, with the
    /// request's MCP server, modes and prompt sent on. None when it doesn't,
    /// or its process is gone.
    pub(crate) fn take_spare(&mut self, request: &RunRequest) -> Option<Run> {
        if request.resume.is_some() || !self.spare.as_ref()?.fits(&request.cwd, &request.config) {
            return None;
        }
        let run = self.spare.take()?.run;
        run.handle.set_mcp(request.mcp.clone());
        run.handle.set_modes(request.config.access, request.config.plan);
        run.handle
            .send(request.prompt.clone(), request.attachments.clone())
            .then_some(run)
    }

    /// Closes the spare; chats' warm runs close with the other runs.
    pub(crate) fn close(&mut self) {
        if let Some(spare) = self.spare.take() {
            spare.run.handle.close();
        }
        self.leases.clear();
    }
}

impl Engine {
    /// Starts the chat's run ahead of its next prompt, or renews the lease
    /// of the one started for it. Does nothing when it has a run up
    /// already, its harness can't warm, or its folder is gone.
    pub fn warm(&self, chat_id: &str) -> Result<()> {
        let chat = self.chat(chat_id)?;
        let mut state = self.state();
        let until = Instant::now() + LEASE;
        if state.runs.contains_key(chat_id) {
            if let Some((_, lapses)) = state.warm.leases.get_mut(chat_id) {
                *lapses = until;
            }
            return Ok(());
        }
        // A handoff's summary still being written goes into the next prompt.
        if state.summarizing.contains_key(chat_id) || !Path::new(chat.work_dir()).is_dir() {
            return Ok(());
        }
        let Some(harness) = self.harness(chat.config.harness) else {
            return Ok(());
        };
        let request = RunRequest {
            cwd: chat.work_dir().to_owned(),
            resume: chat.session_id.clone(),
            config: chat.config.clone(),
            mcp: lock(&self.shared.mcp).as_ref().map(|m| m.for_chat(chat_id)),
            ..RunRequest::default()
        };
        let run = match harness.warm(request) {
            Some(Ok(run)) => run,
            None => return Ok(()),
            Some(Err(error)) => {
                eprintln!("[engine] warming {chat_id}: {error}");
                return Ok(());
            }
        };
        let crate::State { runs, next_run, .. } = &mut *state;
        let id = self.add_run(runs, next_run, chat_id, run, None);
        state.warm.leases.insert(chat_id.into(), (id, until));
        self.lapse(chat_id.into(), id);
        Ok(())
    }

    /// Starts a run in `cwd` on `config` for the new-chat view's next
    /// prompt, or renews the lease of the one started for it. One that
    /// doesn't fit closes.
    pub fn warm_new(&self, cwd: &str, config: &ChatConfig) {
        let mut state = self.state();
        let until = Instant::now() + LEASE;
        if let Some(spare) = &mut state.warm.spare
            && spare.fits(cwd, config)
        {
            spare.until = until;
            return;
        }
        if let Some(old) = state.warm.spare.take() {
            old.run.handle.close();
        }
        if !Path::new(cwd).is_dir() {
            return;
        }
        let Some(harness) = self.harness(config.harness) else {
            return;
        };
        // No MCP server until it's known whose it is.
        let request = RunRequest {
            cwd: cwd.into(),
            config: config.clone(),
            ..RunRequest::default()
        };
        let run = match harness.warm(request) {
            Some(Ok(run)) => run,
            None => return,
            Some(Err(error)) => {
                eprintln!("[engine] warming a new chat: {error}");
                return;
            }
        };
        state.next_run += 1;
        let id = state.next_run;
        state.warm.spare = Some(Spare {
            id,
            cwd: cwd.into(),
            config: config.clone(),
            run,
            until,
        });
        self.lapse_spare(id);
    }

    /// Closes the chat's warm run `id` once its lease is up, unless a turn
    /// took it first.
    fn lapse(&self, chat_id: String, id: u64) {
        let engine = self.clone();
        tokio::spawn(async move {
            loop {
                let lapses = match engine.state().warm.leases.get(&chat_id) {
                    Some(&(lease, lapses)) if lease == id => lapses,
                    _ => return,
                };
                tokio::time::sleep_until(lapses).await;
                let mut state = engine.state();
                match state.warm.leases.get(&chat_id) {
                    Some(&(lease, lapses)) if lease == id => {
                        if Instant::now() < lapses {
                            continue;
                        }
                    }
                    _ => return,
                }
                state.warm.leases.remove(&chat_id);
                let unused = state
                    .runs
                    .get(&chat_id)
                    .is_some_and(|live| live.id == id && live.turn.is_none() && live.finished == 0);
                if unused && let Some(live) = state.runs.remove(&chat_id) {
                    live.handle.close();
                }
                return;
            }
        });
    }

    /// Closes spare `id` once its lease is up, unless a chat took it first.
    fn lapse_spare(&self, id: u64) {
        let engine = self.clone();
        tokio::spawn(async move {
            loop {
                let lapses = match &engine.state().warm.spare {
                    Some(spare) if spare.id == id => spare.until,
                    _ => return,
                };
                tokio::time::sleep_until(lapses).await;
                let mut state = engine.state();
                match &state.warm.spare {
                    Some(spare) if spare.id == id => {
                        if Instant::now() < spare.until {
                            continue;
                        }
                    }
                    _ => return,
                }
                if let Some(spare) = state.warm.spare.take() {
                    spare.run.handle.close();
                }
                return;
            }
        });
    }
}
