//! Each chat's queue: prompts sent while a turn runs (or while a handoff's
//! summary is written) wait here, in the chat's [`Session`](vespcode_proto::Session),
//! and go one by one as turns end. After the user stops a turn the queue is
//! held until a turn they start ends, or one is sent now.

use vespcode_proto::{MessagePart, QueuedPrompt};

use crate::{Engine, Result, State};

impl Engine {
    /// Drops a queued prompt; false if it's no longer queued (it was sent).
    pub fn cancel_queued(&self, chat_id: &str, id: &str) -> bool {
        let mut state = self.state();
        let was_queued = state.sessions.get(chat_id).is_some_and(|s| s.queued.iter().any(|q| q.id == id));
        if was_queued {
            state.update_session(chat_id, |s| {
                s.queued.retain(|q| q.id != id);
                s.held &= !s.queued.is_empty();
            });
        }
        was_queued
    }

    /// Puts the queue in `order` (queued ids); ids it leaves out keep their
    /// place after those it names.
    pub fn reorder_queued(&self, chat_id: &str, order: &[String]) {
        let mut state = self.state();
        state.update_session(chat_id, |s| {
            let rank = |q: &QueuedPrompt| order.iter().position(|id| *id == q.id).unwrap_or(usize::MAX);
            s.queued.sort_by_key(rank);
        });
    }

    /// Sends a queued prompt now: the running turn is stopped and it goes
    /// next, ahead of the rest, which then follow without a hold.
    pub fn send_queued_now(&self, chat_id: &str, id: &str) -> Result<()> {
        self.send_now(&mut self.state(), chat_id, id)
    }

    pub(crate) fn send_now(&self, state: &mut State, chat_id: &str, id: &str) -> Result<()> {
        let Some(at) = state.sessions.get(chat_id).and_then(|s| s.queued.iter().position(|q| q.id == id)) else {
            return Ok(());
        };
        state.update_session(chat_id, |s| {
            let item = s.queued.remove(at);
            s.queued.insert(0, item);
            s.held = false;
        });
        match state.runs.get_mut(chat_id).filter(|live| live.turn.is_some()) {
            // Its end starts the queue.
            Some(live) => {
                live.handle.interrupt();
                live.stopped = false;
                live.take_back = None;
                live.after_tool.clear();
                Ok(())
            }
            // Waiting on a handoff's summary: it goes without.
            None => {
                self.skip_summary(state, chat_id);
                self.next_queued(state, chat_id)
            }
        }
    }

    /// Starts the queue's first prompt, unless it's held or a turn runs.
    pub(crate) fn next_queued(&self, state: &mut State, chat_id: &str) -> Result<()> {
        if state.working(chat_id) || state.summarizing.contains_key(chat_id) {
            return Ok(());
        }
        let Some(session) = state.sessions.get(chat_id).filter(|s| !s.held && !s.queued.is_empty()) else {
            return Ok(());
        };
        let next = session.queued[0].clone();
        state.update_session(chat_id, |s| {
            s.queued.remove(0);
        });
        self.start(state, chat_id, Some(next.prompt), next.attachments)
    }

    /// [`Engine::next_queued`], once a turn or a wait has ended: a prompt
    /// that can't start is only logged.
    pub(crate) fn start_next(&self, state: &mut State, chat_id: &str) {
        if let Err(error) = self.next_queued(state, chat_id) {
            eprintln!("[engine] queue of {chat_id}: {error}");
        }
    }

    /// A tool call of the turn in flight finished: once none still runs, the
    /// first prompt sent to go after one stops the turn and goes next.
    pub(crate) fn after_tool(&self, state: &mut State, chat_id: &str) {
        let Some(live) = state.runs.get(chat_id).filter(|live| !live.after_tool.is_empty() && !live.stopped) else {
            return;
        };
        let running = live.turn.as_ref().is_some_and(|turn| {
            turn.assistant
                .parts
                .iter()
                .any(|p| matches!(p, MessagePart::Tool { resolved: false, .. }))
        });
        if running {
            return;
        }
        let next = state
            .sessions
            .get(chat_id)
            .and_then(|s| s.queued.iter().find(|q| live.after_tool.contains(&q.id)))
            .map(|q| q.id.clone());
        let result = match next {
            Some(id) => self.send_now(state, chat_id, &id),
            // Cancelled since.
            None => {
                if let Some(live) = state.runs.get_mut(chat_id) {
                    live.after_tool.clear();
                }
                Ok(())
            }
        };
        if let Err(error) = result {
            eprintln!("[engine] queue of {chat_id}: {error}");
        }
    }
}
