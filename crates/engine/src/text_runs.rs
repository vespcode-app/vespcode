//! Text runs: throwaway runs that only write text (a chat's title, a
//! worktree's branch name, a handoff's summary), on what
//! [`Hooks::text_model`](crate::Hooks::text_model) names for each use.

use std::time::Duration;

use vespcode_harness::{HarnessError, Run};
use vespcode_proto::{AgentEvent, DoneStatus};

use crate::{Engine, TextUse};

/// How long a finished text run gets to exit.
const EXIT_GRACE: Duration = Duration::from_secs(5);

impl Engine {
    /// Starts a text run for `purpose` answering `prompt`; `None` while
    /// that use is off.
    pub(crate) fn run_text(&self, purpose: TextUse, prompt: String) -> Option<Result<Run, HarnessError>> {
        let text = (self.shared.hooks.text_model)(purpose)?;
        Some(match self.harness(text.harness) {
            Some(harness) => harness.run_text(prompt, Some(&text.model)),
            None => Err(HarnessError::NotInstalled(text.harness.as_str())),
        })
    }

    /// One text run's text, for `purpose`; `None` while that use is off, or
    /// when the run fails (logged as `what`'s).
    pub(crate) async fn text(&self, purpose: TextUse, prompt: String, timeout: Duration, what: &str) -> Option<String> {
        let run = match self.run_text(purpose, prompt)? {
            Ok(run) => run,
            Err(error) => {
                eprintln!("[engine] {what} run: {error}");
                return None;
            }
        };
        match collect_text(run, timeout).await {
            Ok(text) => Some(text),
            Err(error) => {
                eprintln!("[engine] {what}: {error}");
                None
            }
        }
    }
}

/// `task`, then the session request it's about.
pub(crate) fn about_request(task: &str, prompt: &str) -> String {
    format!(
        "{task}\n\nSession request (JSON string):\n{}",
        serde_json::to_string(prompt).unwrap_or_default()
    )
}

/// The run's text up to its `Done`. A tool call fails it: a text run must
/// never act.
pub(crate) async fn collect_text(run: Run, timeout: Duration) -> Result<String, String> {
    let Run { mut events, handle } = run;
    let result = tokio::time::timeout(timeout, async {
        let mut text = String::new();
        while let Some(event) = events.recv().await {
            match event {
                AgentEvent::TextDelta { text: delta } => text.push_str(&delta),
                AgentEvent::ToolCall { .. } => return Err("it tried to use a tool".to_owned()),
                AgentEvent::Error { message } => return Err(message),
                AgentEvent::Done {
                    status: DoneStatus::Completed,
                } => return Ok(text),
                AgentEvent::Done { status } => return Err(format!("ended {status:?}")),
                _ => {}
            }
        }
        Err("the run ended before its turn did".to_owned())
    })
    .await
    .unwrap_or_else(|_| Err("timed out".to_owned()));
    handle.close();
    let _ = tokio::time::timeout(EXIT_GRACE, async { while events.recv().await.is_some() {} }).await;
    result
}
