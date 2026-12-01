//! The user's PATH, for an app opened from the Finder or the Dock: launchd
//! starts those with `/usr/bin:/bin:/usr/sbin:/sbin`, and the agents, MCP
//! servers and git hooks VespCode starts would find nothing the user
//! installed. So it's asked of their shell, once, on the way up.

use std::ffi::OsStr;
use std::io::{BufRead, BufReader, Read};
use std::os::unix::process::CommandExt;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::thread;
use std::time::Duration;

/// How long the shell gets to say: the window waits on it.
const PATIENCE: Duration = Duration::from_secs(5);
/// Around the answer, as the user's startup files may print things too.
const MARK: &str = "__vespcode_path__";

/// Gives this process the PATH of the user's shell. Started from a terminal
/// (`TERM` is set), it has the one it should already. The error is for the
/// log, which isn't up yet; PATH is then as it was.
///
/// # Safety
///
/// Nothing else may be running: it writes the environment.
pub unsafe fn adopt() -> Result<(), String> {
    if std::env::var_os("TERM").is_some() {
        return Ok(());
    }
    let shell = std::env::var_os("SHELL").filter(|s| !s.is_empty()).unwrap_or_else(|| "/bin/zsh".into());
    let path = ask(&shell, PATIENCE)?;
    let path = merge(OsStr::new(&path), &std::env::var_os("PATH").unwrap_or_default())?;
    // SAFETY: the caller's promise, and `ask` joins its thread before it
    // returns a path.
    unsafe { std::env::set_var("PATH", path) };
    Ok(())
}

/// The PATH `shell` ends up with as a login shell that is interactive too:
/// `.zprofile` has Homebrew's folder, `.zshrc` bun's and nvm's.
fn ask(shell: &OsStr, patience: Duration) -> Result<String, String> {
    let name = shell.to_string_lossy();
    // Only programs by their full path: it reads the same in zsh, bash and
    // fish, and no alias gets in the way.
    let script = format!("/bin/echo {MARK}; /usr/bin/printenv PATH; /bin/echo {MARK}");
    let mut child = Command::new(shell)
        .args(["-lic", &script])
        // oh-my-zsh's offer to update, and its tmux plugin.
        .env("DISABLE_AUTO_UPDATE", "true")
        .env("ZSH_TMUX_AUTOSTART", "false")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        // Leads its own process group, so giving up reaches what it started.
        .process_group(0)
        .spawn()
        .map_err(|e| format!("{name} didn't start: {e}"))?;

    let stdout = child.stdout.take().expect("stdout is piped");
    let (answer, answered) = mpsc::channel();
    // Done at the second mark: something a startup file left running may
    // hold the pipe open for as long as it lives.
    let reader = thread::spawn(move || {
        let _ = answer.send(answer_in(stdout));
    });
    let Ok(path) = answered.recv_timeout(patience) else {
        let _ = Command::new("/bin/kill").args(["-KILL", "--", &format!("-{}", child.id())]).status();
        let _ = child.kill();
        let _ = child.wait();
        return Err(format!("{name} took longer than {}s to say", patience.as_secs_f32()));
    };
    let _ = child.kill();
    let _ = child.wait();
    let _ = reader.join();
    path.ok_or_else(|| format!("{name} didn't say"))
}

/// What's between the marks, if anything.
fn answer_in(output: impl Read) -> Option<String> {
    let mut lines = BufReader::new(output).split(b'\n').map_while(Result::ok);
    // A startup file's last line may lack its newline.
    lines.find(|line| line.ends_with(MARK.as_bytes()))?;
    let path = String::from_utf8(lines.next()?).ok()?;
    let closed = lines.next()? == MARK.as_bytes();
    (closed && path.contains('/')).then_some(path)
}

/// The shell's folders, then those of `current` it doesn't have, each once.
/// Relative ones are dropped: they'd mean a different folder in every chat.
fn merge(shell: &OsStr, current: &OsStr) -> Result<std::ffi::OsString, String> {
    let mut dirs: Vec<PathBuf> = Vec::new();
    for dir in std::env::split_paths(shell).chain(std::env::split_paths(current)) {
        if dir.is_absolute() && !dirs.contains(&dir) {
            dirs.push(dir);
        }
    }
    std::env::join_paths(dirs).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::os::unix::fs::PermissionsExt;
    use std::time::Instant;

    /// A shell that runs `startup`, then what it's asked to.
    fn fake_shell(dir: &tempfile::TempDir, startup: &str) -> PathBuf {
        let path = dir.path().join("shell");
        fs::write(&path, format!("#!/bin/sh\n{startup}\neval \"$2\"\n")).unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
        path
    }

    #[test]
    fn path_is_read_past_startup_noise() {
        let dir = tempfile::tempdir().unwrap();
        let shell = fake_shell(&dir, "echo hello; printf 'no newline'; export PATH='/a b/bin:/usr/bin'");
        assert_eq!(ask(shell.as_os_str(), PATIENCE).unwrap(), "/a b/bin:/usr/bin");
    }

    #[test]
    fn what_startup_leaves_running_is_not_waited_for() {
        let dir = tempfile::tempdir().unwrap();
        let shell = fake_shell(&dir, "/bin/sleep 8 & export PATH=/a/bin");
        let start = Instant::now();
        assert_eq!(ask(shell.as_os_str(), PATIENCE).unwrap(), "/a/bin");
        assert!(start.elapsed() < Duration::from_secs(4));
    }

    #[test]
    fn a_shell_that_hangs_is_given_up_on() {
        let dir = tempfile::tempdir().unwrap();
        let shell = fake_shell(&dir, "/bin/sleep 30");
        let start = Instant::now();
        assert!(ask(shell.as_os_str(), Duration::from_millis(300)).is_err());
        assert!(start.elapsed() < Duration::from_secs(5));
    }

    #[test]
    fn a_shell_that_fails_is_an_error() {
        let dir = tempfile::tempdir().unwrap();
        let shell = fake_shell(&dir, "exit 1");
        assert!(ask(shell.as_os_str(), PATIENCE).is_err());
        assert!(ask(OsStr::new("/no/such/shell"), PATIENCE).is_err());
    }

    #[test]
    fn folders_are_merged_once_shell_first() {
        let merged = merge(OsStr::new("/a:/usr/bin:.::/a"), OsStr::new("/usr/bin:/bin")).unwrap();
        assert_eq!(merged, "/a:/usr/bin:/bin");
    }
}
