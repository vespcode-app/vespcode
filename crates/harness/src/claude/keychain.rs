//! Claude Code's login in the macOS Keychain, where the CLI keeps it instead
//! of `.credentials.json` (its fallback when the Keychain refuses a write).
//!
//! Read through `/usr/bin/security`, as the CLI does: it made the item with
//! that tool, so the tool reads it without asking the user. An app opening
//! the item itself would bring up a permission prompt.

use std::ffi::OsStr;
use std::path::Path;
use std::time::Duration;

use sha2::{Digest, Sha256};

use super::overrides;
use crate::HarnessError;
use crate::cli::{self, failed, output};

const TIMEOUT: Duration = Duration::from_secs(15);
/// `security`'s exit code when there's no such item.
const NOT_FOUND: i32 = 44;

/// The login's JSON; `None` when the Keychain holds none.
pub(super) async fn login() -> Result<Option<String>, HarnessError> {
    let dir = overrides::env_var("CLAUDE_SECURESTORAGE_CONFIG_DIR").or_else(|| overrides::env_var("CLAUDE_CONFIG_DIR"));
    let mut cmd = cli::captured(cli::command(Path::new("/usr/bin/security")));
    cmd.arg("find-generic-password");
    if let Some(user) = overrides::env_var("USER") {
        cmd.arg("-a").arg(account(&user));
    }
    cmd.args(["-w", "-s", &service(dir.as_deref())]);
    let out = output(cmd, TIMEOUT, "The Keychain").await?;
    match out.code {
        Some(0) => Ok(Some(out.stdout)),
        Some(NOT_FOUND) => Ok(None),
        _ => Err(failed(format!("Couldn't read Claude's login from the Keychain: {}", out.complaint()))),
    }
}

/// The item's account: the user's name, unless the CLI won't put it in a
/// command line.
fn account(user: &OsStr) -> &str {
    user.to_str()
        .filter(|u| u.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-')))
        .unwrap_or("claude-code-user")
}

/// The item's name: one per config folder, when it isn't the CLI's own.
fn service(config_dir: Option<&OsStr>) -> String {
    let base = "Claude Code-credentials";
    match config_dir {
        None => base.to_owned(),
        Some(dir) => {
            let hash = Sha256::digest(dir.as_encoded_bytes());
            let short: String = hash.iter().take(4).map(|b| format!("{b:02x}")).collect();
            format!("{base}-{short}")
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_the_item_as_the_cli_does() {
        assert_eq!(service(None), "Claude Code-credentials");
        // The first 8 hex digits of sha256("abc").
        assert_eq!(service(Some(OsStr::new("abc"))), "Claude Code-credentials-ba7816bf");
        assert_eq!(account(OsStr::new("ann.b-c_1")), "ann.b-c_1");
        assert_eq!(account(OsStr::new("ann b")), "claude-code-user");
    }
}
