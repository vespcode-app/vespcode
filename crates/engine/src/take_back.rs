//! Taking a prompt back: the user stops a turn the agent hasn't answered yet
//! (nothing but thinking came), so the turn leaves the transcript and its
//! prompt goes back to the composer. The agent may have read it all the same:
//! a chat with nothing before it starts a new session, any other's agent is
//! told with the next prompt.

use std::collections::HashSet;

use vespcode_proto::{Chat, ChatsUpdate, DoneStatus, MessagePart, MessagesUpdate, QueuedPrompt};
use vespcode_store::Turn;
use tokio::sync::oneshot;

use crate::{Engine, Result, Watchers};

/// What came of taking a turn back.
pub(crate) struct TakenBack {
    pub(crate) prompt: QueuedPrompt,
    /// The chat has no messages left: its run closes, and the next prompt
    /// starts a new session.
    pub(crate) fresh: bool,
}

impl Engine {
    /// [`Engine::interrupt`], taking the turn's prompt back if it ends
    /// unanswered; resolves to that prompt once it has. Never for a chat an
    /// agent started, whose prompts aren't the user's.
    pub async fn stop(&self, chat_id: &str) -> Option<QueuedPrompt> {
        let own = self.chat(chat_id).is_ok_and(|chat| chat.parent_chat_id.is_none());
        let taken = {
            let mut state = self.state();
            let live = state.runs.get_mut(chat_id);
            live.filter(|live| own && live.turn.as_ref().is_some_and(unanswered)).map(|live| {
                let (sender, taken) = oneshot::channel();
                live.take_back = Some(sender);
                taken
            })
        };
        self.interrupt(chat_id);
        // Dropped unsent: the agent answered first.
        taken?.await.ok()
    }

    /// Takes back the turn being stopped, if it's still unanswered: its
    /// messages go, as if it was never sent.
    pub(crate) fn take_back(&self, watchers: &mut Watchers, turn: &Turn) -> Option<TakenBack> {
        if !unanswered(turn) {
            return None;
        }
        let user = turn.user.as_ref()?;
        let text = user.parts.iter().find_map(|p| match p {
            MessagePart::Text { text, .. } => Some(text.clone()),
            _ => None,
        });
        let prompt = QueuedPrompt {
            id: user.id.clone(),
            prompt: text.unwrap_or_default(),
            attachments: user.attachments.clone(),
        };
        let (chat, fresh) = match self.drop_turn(turn) {
            Ok(dropped) => dropped,
            Err(error) => {
                eprintln!("[engine] taking back a prompt of {}: {error}", turn.chat_id);
                return None;
            }
        };
        let message_ids = vec![user.id.clone(), turn.assistant.id.clone()];
        watchers.messages(&turn.chat_id, MessagesUpdate::Removed { message_ids });
        watchers.chats(ChatsUpdate::Upsert { chat: Box::new(chat) });
        watchers.chats(ChatsUpdate::TurnEnded {
            chat_id: turn.chat_id.clone(),
            status: DoneStatus::Interrupted,
        });
        Some(TakenBack { prompt, fresh })
    }

    /// Deletes `turn`; the chat as it was before it, and whether nothing is left in it.
    fn drop_turn(&self, turn: &Turn) -> Result<(Chat, bool)> {
        self.store().delete_turn(turn)?;
        let last = self.store().messages(&turn.chat_id)?.pop();
        let fresh = last.is_none();
        let chat = self.store().update_chat(&turn.chat_id, |chat| {
            chat.last_message_at = last.map(|m| m.created_at + m.duration_ms.unwrap_or(0));
            if fresh {
                chat.session_id = None;
                chat.context = None;
                // It went with the prompt, to the session just dropped.
                if let Some(handoff) = chat.handoffs.last_mut() {
                    handoff.delivered = false;
                }
            }
        })?;
        Ok((chat, fresh))
    }
}

/// The user's turn has nothing from the agent yet but thinking.
fn unanswered(turn: &Turn) -> bool {
    turn.user.is_some()
        && turn.assistant.parts.iter().all(|part| match part {
            MessagePart::Reasoning { .. } => true,
            MessagePart::Text { text, .. } => text.trim().is_empty(),
            _ => false,
        })
}

/// Tells the agent its last prompt was taken back, once. Never with a slash
/// command, which must stay at the start: it waits for a prompt.
pub(crate) fn note(taken_back: &mut HashSet<String>, chat: &Chat, prompt: &str) -> Option<&'static str> {
    if prompt.trim_start().starts_with('/') || !taken_back.remove(&chat.id) {
        return None;
    }
    // A new session never saw it.
    chat.session_id.as_ref()?;
    Some(
        "[Note from VespCode, not the user: the user stopped you before you answered a message they had just sent, \
         and took it back. If an unanswered message comes right before this one, disregard it: this one replaces it.]",
    )
}
