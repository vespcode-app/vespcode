//! Grok: spawns xAI's `grok` CLI as `grok agent stdio` and speaks the Agent
//! Client Protocol over stdin/stdout ([`acp`]), with grok's `_x.ai/…`
//! extensions where ACP has nothing.
//!
//! - A run is one ACP session: `session/new`, or `session/resume` with the
//!   chat's session id (one that can't be resumed is replaced by a new
//!   session, with a note), then `session/prompt` per prompt. A prompt sent
//!   mid-turn waits for the turn to end.
//! - The model is the `model` config option, its effort `reasoning_effort`.
//! - `session/update`s become events in [`normalize`]: message and thought
//!   chunks, tool calls by grok's own tool names (`_meta["x.ai/tool"]`),
//!   `todo_write` as the turn's todo list, the session's commands and skills.
//!   The prompt's answer carries the turn's usage and the context's size.
//! - Access: sessions open with `yoloMode` off and grok's permission
//!   requests are answered here by the mode (full access allows everything,
//!   auto-accept edits allows edits) or asked as [`InputRequest::Approval`]s.
//!   ⚠ grok's own `permission_mode = "always-approve"` (`~/.grok/config.toml`)
//!   still wins: then it asks nothing. Plan mode is grok's `plan` mode; its
//!   `_x.ai/exit_plan_mode` is asked as [`InputRequest::Plan`], its
//!   `_x.ai/ask_user_question` as [`InputRequest::Questions`].
//! - Text runs replace the system prompt (`_meta.systemPromptOverride`) and
//!   refuse every tool call.
//! - Attachments: paths listed under the prompt, images also as image
//!   blocks. Slash commands and skills go to grok as typed.
//! - Interrupt is `session/cancel`; a turn that doesn't report its end
//!   within a few seconds is reported interrupted anyway.
//! - Models come from `initialize` (`_meta.modelState`), cached and
//!   refreshed in the background.
//!
//! [`InputRequest::Approval`]: vespcode_proto::InputRequest::Approval
//! [`InputRequest::Plan`]: vespcode_proto::InputRequest::Plan
//! [`InputRequest::Questions`]: vespcode_proto::InputRequest::Questions

mod acp;
mod models;
mod normalize;
pub mod provider;
mod session;

use std::path::{Path, PathBuf};

use tokio::process::Command;
use vespcode_proto::{Catalog, CommandKind, HarnessId, RunRequest, SlashCommand};

use crate::{BoxFuture, Harness, HarnessError, Run, cli};
use session::CommandCache;

const NAME: &str = "grok";

/// A `grok` command without a console window.
fn command(exe: &Path) -> Command {
    cli::command(exe)
}

/// grok's built-in commands, offered before a session lists its own.
const BUILTINS: &[(&str, &str)] = &[
    ("compact", "Compress conversation history to save context window"),
    ("context", "Show context window usage and session stats"),
    ("goal", "Set, manage, or check an autonomous goal"),
    ("loop", "Run a prompt on a recurring interval"),
    ("deep-research", "Research with bounded parallel agents, cross-check evidence, and write a cited report"),
];

/// Grok as a [`Harness`]. Its [`Options`] are read as each call starts.
pub struct Grok {
    options: Box<dyn Fn() -> Options + Send + Sync>,
    models: crate::models::Cache,
    commands: CommandCache,
}

/// What each Grok run starts with, beyond its request.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Options {
    /// The `grok` binary; else [`find`] finds it.
    pub binary: Option<PathBuf>,
}

impl Grok {
    pub fn new(options: impl Fn() -> Options + Send + Sync + 'static) -> Self {
        Self {
            options: Box::new(options),
            models: Default::default(),
            commands: CommandCache::default(),
        }
    }

    fn exe(&self) -> Result<PathBuf, HarnessError> {
        find((self.options)().binary.as_deref())
    }

    fn start(&self, request: RunRequest, text: bool) -> Result<Run, HarnessError> {
        let exe = self.exe()?;
        Ok(session::start(session::Launch {
            exe,
            request,
            text,
            commands: self.commands.clone(),
        }))
    }
}

impl Harness for Grok {
    fn id(&self) -> HarnessId {
        HarnessId::Grok
    }

    fn catalog(&self) -> Catalog {
        let exe = self.exe().ok();
        if let Some(exe) = &exe {
            models::refresh(&self.models, exe);
        }
        self.models.listed().unwrap_or_default().catalog(exe.is_some())
    }

    fn run(&self, request: RunRequest) -> Result<Run, HarnessError> {
        self.start(request, false)
    }

    /// A session in an empty scratch folder with [`crate::TEXT_INSTRUCTIONS`]
    /// as its system prompt; every tool call it asks for is refused.
    fn run_text(&self, prompt: String, model: Option<&str>) -> Result<Run, HarnessError> {
        let mut request = crate::text_request(NAME, prompt, model)?;
        request.config.harness = HarnessId::Grok;
        self.start(request, true)
    }

    /// What the last session in `cwd` listed, else grok's built-ins: listing
    /// them takes a session, which grok keeps on disk.
    fn commands<'a>(&'a self, cwd: &'a str) -> BoxFuture<'a, Result<Vec<SlashCommand>, HarnessError>> {
        Box::pin(async move {
            if let Some(listed) = self.commands.lock().unwrap().get(cwd) {
                return Ok(listed.clone());
            }
            Ok(BUILTINS
                .iter()
                .map(|(name, description)| SlashCommand {
                    name: (*name).into(),
                    description: (*description).into(),
                    input_hint: None,
                    kind: CommandKind::Command,
                })
                .collect())
        })
    }
}

/// The `grok` binary: `binary` when given, else on PATH or where its
/// installer puts it (`~/.grok/bin`).
pub fn find(binary: Option<&Path>) -> Result<PathBuf, HarnessError> {
    cli::find(NAME, binary, || {
        let mut paths = Vec::new();
        if let Some(home) = cli::home_dir() {
            if cfg!(windows) {
                paths.push(home.join(r".grok\bin\grok.exe"));
            } else {
                paths.push(home.join(".grok/bin/grok"));
                paths.push(home.join(".local/bin/grok"));
                paths.push("/opt/homebrew/bin/grok".into());
                paths.push("/usr/local/bin/grok".into());
            }
        }
        paths
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_missing_binary_is_reported_and_not_installed() {
        let grok = Grok::new(|| Options {
            binary: Some("/nowhere/grok".into()),
        });
        assert!(matches!(grok.exe(), Err(HarnessError::BinaryMissing(_))));
        assert!(!grok.catalog().installed);
        assert!(matches!(grok.run(RunRequest::default()), Err(HarnessError::BinaryMissing(_))));
    }
}
