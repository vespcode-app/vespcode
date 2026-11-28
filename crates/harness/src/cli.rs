//! Starting the agents' CLIs: finding them, spawning them without a console
//! window, writing their stdin, keeping the end of their stderr, and running
//! their one-off commands (`--version`, `update`, installers) to the end.

use std::path::{Path, PathBuf};
use std::process::{ExitStatus, Stdio};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use vespcode_proto::{AgentEvent, DoneStatus};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::process::{Child, ChildStderr, ChildStdin, Command};
use tokio::sync::mpsc;

use crate::HarnessError;

/// How much of a CLI's stderr is kept for error messages.
const STDERR_TAIL_BYTES: usize = 4096;
/// How many of a failed command's last lines its error shows.
const COMPLAINT_LINES: usize = 4;
/// How long a CLI gets to exit after stdin closes before it's killed.
pub(crate) const EXIT_GRACE: Duration = Duration::from_secs(3);

pub(crate) fn home_dir() -> Option<PathBuf> {
    std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from)
}

/// Where a run works: `cwd`, else the home folder.
pub(crate) fn working_dir(cwd: &str) -> Option<PathBuf> {
    match cwd.trim() {
        "" => home_dir(),
        cwd => Some(PathBuf::from(cwd)),
    }
}

/// The CLI `name`: `binary` when given, else on PATH, else the first of
/// `locations` that exists: where its installers put it. An app started
/// from Finder or the Start menu may not see the shell's PATH, and one
/// running when the CLI was installed never sees the new entry.
pub(crate) fn find(
    name: &'static str,
    binary: Option<&Path>,
    locations: impl FnOnce() -> Vec<PathBuf>,
) -> Result<PathBuf, HarnessError> {
    if let Some(binary) = binary {
        return if binary.is_file() {
            Ok(binary.to_owned())
        } else {
            Err(HarnessError::BinaryMissing(binary.display().to_string()))
        };
    }
    find_on_path(name)
        .or_else(|| locations().into_iter().find(|p| p.is_file()))
        .ok_or(HarnessError::NotInstalled(name))
}

fn find_on_path(name: &str) -> Option<PathBuf> {
    let extensions: &[&str] = if cfg!(windows) {
        &["exe", "cmd", "bat"]
    } else {
        &[""]
    };
    std::env::split_paths(&std::env::var_os("PATH")?).find_map(|dir| {
        extensions.iter().find_map(|ext| {
            let path = dir.join(name).with_extension(ext);
            path.is_file().then_some(path)
        })
    })
}

/// A command running `exe` without a console window. npm installs `.cmd`
/// shims, which only run through `cmd /C`.
pub(crate) fn command(exe: &Path) -> Command {
    let is_batch = exe
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("cmd") || e.eq_ignore_ascii_case("bat"));
    let mut cmd = if is_batch {
        let mut cmd = Command::new("cmd");
        cmd.arg("/C").arg(exe);
        cmd
    } else {
        Command::new(exe)
    };
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    // Leads its own process group, so `kill_tree` reaches what it starts.
    #[cfg(unix)]
    cmd.process_group(0);
    cmd
}

/// `cmd` with no stdin and its output captured.
pub(crate) fn captured(mut cmd: Command) -> Command {
    cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    cmd
}

/// An installer script's command: `powershell` in PowerShell on Windows,
/// else `unix` in `shell -c`.
pub(crate) fn installer(powershell: &str, shell: &str, unix: &str) -> Command {
    let cmd = if cfg!(windows) {
        let mut cmd = command(Path::new("powershell"));
        cmd.args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", powershell]);
        cmd
    } else {
        let mut cmd = command(Path::new(shell));
        cmd.args(["-c", unix]);
        cmd
    };
    captured(cmd)
}

/// `CREATE_NO_WINDOW`: a console child opens no window of its own.
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Stops the process and everything it started (an npm shim's `cmd` →
/// `node` chain): `taskkill /T` on Windows, the process group on unix.
pub(crate) async fn kill_tree(child: &mut Child) {
    if let Some(pid) = child.id() {
        #[cfg(windows)]
        {
            let mut taskkill = Command::new("taskkill");
            taskkill
                .args(["/T", "/F", "/PID", &pid.to_string()])
                .creation_flags(CREATE_NO_WINDOW)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null());
            let _ = tokio::time::timeout(Duration::from_secs(5), taskkill.status()).await;
        }
        #[cfg(unix)]
        {
            let group = format!("-{pid}");
            let signal = |sig: &'static str| {
                let mut kill = Command::new("kill");
                kill.args([sig, "--", &group])
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null());
                kill
            };
            let _ = signal("-TERM").status().await;
            if tokio::time::timeout(Duration::from_secs(2), child.wait()).await.is_ok() {
                return;
            }
            let _ = signal("-KILL").status().await;
        }
    }
    let _ = child.kill().await;
}

/// Writes lines in order; dropping every sender closes stdin.
pub(crate) async fn write_stdin(mut stdin: ChildStdin, mut lines: mpsc::UnboundedReceiver<String>) {
    while let Some(mut line) = lines.recv().await {
        line.push('\n');
        if stdin.write_all(line.as_bytes()).await.is_err() || stdin.flush().await.is_err() {
            return;
        }
    }
}

/// The last few KB a CLI printed to stderr, for error messages.
#[derive(Clone, Default)]
pub(crate) struct StderrTail(Arc<Mutex<String>>);

impl StderrTail {
    /// Follows `stderr` until it closes.
    pub(crate) fn collect(mut stderr: ChildStderr) -> Self {
        let tail = Self::default();
        let kept = Arc::clone(&tail.0);
        tokio::spawn(async move {
            let mut buf = [0u8; 1024];
            while let Ok(n) = stderr.read(&mut buf).await {
                if n == 0 {
                    return;
                }
                let mut tail = kept.lock().unwrap();
                tail.push_str(&String::from_utf8_lossy(&buf[..n]));
                if tail.len() > STDERR_TAIL_BYTES {
                    let mut cut = tail.len() - STDERR_TAIL_BYTES;
                    while !tail.is_char_boundary(cut) {
                        cut += 1;
                    }
                    tail.drain(..cut);
                }
            }
        });
        tail
    }

    pub(crate) fn text(&self) -> String {
        self.0.lock().unwrap().trim().to_owned()
    }

    /// `message`, with what was printed on the lines under it.
    pub(crate) fn under(&self, message: impl Into<String>) -> String {
        let mut message = message.into();
        let stderr = self.text();
        if !stderr.is_empty() {
            message.push('\n');
            message.push_str(&stderr);
        }
        message
    }
}

/// Ends the turn a CLI's exit (with `status`) cut short: interrupted when it
/// was being stopped, else failed with what `who` printed.
pub(crate) async fn end_cut_turn(
    events: &mpsc::Sender<AgentEvent>,
    stopping: bool,
    who: &str,
    stderr: &StderrTail,
    status: Option<ExitStatus>,
) {
    let status = if stopping {
        DoneStatus::Interrupted
    } else {
        let code = status.and_then(|s| s.code()).map_or("unknown".to_owned(), |c| c.to_string());
        let message = stderr.under(format!("{who} exited unexpectedly (exit code {code})."));
        let _ = events.send(AgentEvent::Error { message }).await;
        DoneStatus::Errored
    };
    let _ = events.send(AgentEvent::Done { status }).await;
}

/// Never wakes without a deadline.
pub(crate) async fn sleep_until(deadline: Option<tokio::time::Instant>) {
    match deadline {
        Some(at) => tokio::time::sleep_until(at).await,
        None => std::future::pending().await,
    }
}

/// What a provider check or command that went wrong says.
pub(crate) fn failed(message: impl Into<String>) -> HarnessError {
    HarnessError::Probe(message.into())
}

/// How a command run to its end went: its exit code and what it printed.
pub(crate) struct Output {
    pub code: Option<i32>,
    pub stdout: String,
    pub stderr: String,
}

impl Output {
    pub(crate) fn success(&self) -> bool {
        self.code == Some(0)
    }

    /// The last lines it printed to stderr (else stdout), for an error.
    pub(crate) fn complaint(&self) -> String {
        let text = if self.stderr.trim().is_empty() { &self.stdout } else { &self.stderr };
        last_lines(&strip_ansi(text))
    }
}

/// Runs `cmd` to its end, its output captured; `who` names the CLI should it
/// take longer than `timeout`.
pub(crate) async fn output(mut cmd: Command, timeout: Duration, who: &str) -> Result<Output, HarnessError> {
    let child = cmd.kill_on_drop(true).spawn().map_err(|e| failed(e.to_string()))?;
    let out = tokio::time::timeout(timeout, child.wait_with_output())
        .await
        .map_err(|_| failed(format!("{who} took too long to answer.")))?
        .map_err(|e| failed(e.to_string()))?;
    Ok(Output {
        code: out.status.code(),
        stdout: String::from_utf8_lossy(&out.stdout).into_owned(),
        stderr: String::from_utf8_lossy(&out.stderr).into_owned(),
    })
}

/// [`output`], when the command succeeds; else what it said went wrong.
pub(crate) async fn output_ok(cmd: Command, timeout: Duration, who: &str) -> Result<Output, HarnessError> {
    let out = output(cmd, timeout, who).await?;
    if out.success() { Ok(out) } else { Err(failed(out.complaint())) }
}

/// The last few non-blank lines of `text`, for an error message.
pub(crate) fn last_lines(text: &str) -> String {
    let lines: Vec<&str> = text.lines().map(str::trim).filter(|l| !l.is_empty()).collect();
    lines[lines.len().saturating_sub(COMPLAINT_LINES)..].join("\n")
}

/// `text` without terminal escape sequences.
pub(crate) fn strip_ansi(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\u{1b}' {
            if chars.peek() == Some(&'[') {
                chars.next();
                // Parameters, then one final byte in @–~.
                for c in chars.by_ref() {
                    if ('@'..='~').contains(&c) {
                        break;
                    }
                }
            } else {
                chars.next();
            }
            continue;
        }
        out.push(c);
    }
    out
}

/// The first `x.y.z` in a CLI's `--version` (`2.1.332 (Claude Code)`,
/// `codex-cli 0.167.1`).
pub(crate) fn parse_version(text: &str) -> Option<String> {
    text.split(|c: char| c.is_whitespace() || c == '(' || c == ')')
        .map(|word| word.trim_start_matches('v'))
        .find(|word| {
            let parts: Vec<&str> = word.split('.').collect();
            parts.len() >= 3 && parts.iter().take(3).all(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_digit()))
        })
        .map(str::to_owned)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions_parse() {
        assert_eq!(parse_version("2.1.332 (Claude Code)").as_deref(), Some("2.1.332"));
        assert_eq!(parse_version("codex-cli 0.167.1\n").as_deref(), Some("0.167.1"));
        assert_eq!(parse_version("nothing"), None);
    }

    #[test]
    fn complaints_are_the_last_lines_without_escapes() {
        let out = Output {
            code: Some(1),
            stdout: "ignored".into(),
            stderr: "a\n\n\u{1b}[31mb\u{1b}[0m\nc\nd\ne\n".into(),
        };
        assert_eq!(out.complaint(), "b\nc\nd\ne");
        let quiet = Output { stderr: " ".into(), ..out };
        assert_eq!(quiet.complaint(), "ignored");
    }
}
