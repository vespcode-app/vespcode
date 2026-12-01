//! Keeps the computer from sleeping on its own while agents work
//! (`system.keepAwake`). The screen may still turn off, and a sleep the user
//! asks for (the lid, the power menu) still happens.
//!
//! An agent works while its turn runs, unless that turn waits on the user, and
//! while a background agent of it does. A background command doesn't count: a
//! dev server left running would hold the computer up for good.

use std::collections::HashSet;
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::time::{Duration, Instant};

use tauri::{AppHandle, Manager};
use vespcode_engine::Engine;
use vespcode_proto::{BackgroundTaskKind, ChatsUpdate, Session};

use crate::settings::Settings;

/// How long the hold outlasts the last agent's work: the next turn may be
/// about to start (a background agent's report, a chat another one started),
/// and a computer idle for long could sleep the moment it's let go.
const GRACE: Duration = Duration::from_secs(30);

enum Signal {
    Enabled(bool),
    Chats(ChatsUpdate),
}

/// Reaches the thread that holds the computer awake.
pub struct KeepAwake(Sender<Signal>);

impl KeepAwake {
    /// Follows `engine`'s chats for as long as the app runs.
    pub fn start(engine: &Engine, settings: &Settings) -> Result<Self, Box<dyn std::error::Error>> {
        let (tx, rx) = mpsc::channel();
        let _ = tx.send(Signal::Enabled(settings.system.keep_awake));
        let chats = tx.clone();
        // Only passed on here: the sink runs inside the engine's lock.
        engine.watch_chats(move |update| chats.send(Signal::Chats(update)).is_ok())?;
        std::thread::Builder::new().name("keep-awake".into()).spawn(move || run(&rx))?;
        Ok(Self(tx))
    }
}

/// Applies `system.keepAwake`, at once.
pub fn configure(app: &AppHandle, settings: &Settings) {
    if let Some(keep_awake) = app.try_state::<KeepAwake>() {
        let _ = keep_awake.0.send(Signal::Enabled(settings.system.keep_awake));
    }
}

fn run(signals: &Receiver<Signal>) {
    let mut watch = Watch::default();
    let mut held: Option<imp::Hold> = None;
    // A hold that failed isn't retried until it's next wanted afresh.
    let mut wanted = false;
    loop {
        let signal = match watch.release_at() {
            Some(at) => signals.recv_timeout(at.saturating_duration_since(Instant::now())),
            None => signals.recv().map_err(|_| RecvTimeoutError::Disconnected),
        };
        match signal {
            Ok(signal) => watch.on_signal(signal, Instant::now()),
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => return,
        }
        let want = watch.wants_hold(Instant::now());
        if want == wanted {
            continue;
        }
        wanted = want;
        drop(held.take());
        if want {
            match imp::Hold::take() {
                Ok(hold) => held = Some(hold),
                Err(e) => log::warn!("can't keep the computer awake: {e}"),
            }
        }
        log::debug!("keeping the computer awake: {}", held.is_some());
    }
}

/// Which chats' agents work, and so whether the computer should stay awake.
#[derive(Default)]
struct Watch {
    enabled: bool,
    working: HashSet<String>,
    /// When the last of them stopped; none while one works, or once the
    /// grace after it is over.
    stopped: Option<Instant>,
}

impl Watch {
    fn on_signal(&mut self, signal: Signal, now: Instant) {
        let before = !self.working.is_empty();
        match signal {
            Signal::Enabled(enabled) => self.enabled = enabled,
            Signal::Chats(ChatsUpdate::Snapshot { sessions, .. }) => {
                self.working = sessions.into_iter().filter(works).map(|s| s.chat_id).collect();
            }
            Signal::Chats(ChatsUpdate::Session { session }) => {
                if works(&session) {
                    self.working.insert(session.chat_id);
                } else {
                    self.working.remove(&session.chat_id);
                }
            }
            Signal::Chats(ChatsUpdate::Removed { id }) => {
                self.working.remove(&id);
            }
            Signal::Chats(_) => {}
        }
        if !self.working.is_empty() {
            self.stopped = None;
        } else if before {
            self.stopped = Some(now);
        }
    }

    fn wants_hold(&mut self, now: Instant) -> bool {
        if self.release_at().is_some_and(|at| at <= now) {
            self.stopped = None;
        }
        self.enabled && (!self.working.is_empty() || self.stopped.is_some())
    }

    /// When the grace after the last agent's work ends.
    fn release_at(&self) -> Option<Instant> {
        self.stopped.map(|at| at + GRACE)
    }
}

fn works(session: &Session) -> bool {
    let waiting = session.asking || !session.secrets.is_empty();
    (session.working && !waiting) || session.tasks.iter().any(|t| t.kind == BackgroundTaskKind::Agent)
}

/// A power request: `powercfg /requests` lists it, with its reason.
#[cfg(windows)]
mod imp {
    use std::io;

    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Power::{PowerCreateRequest, PowerRequestSystemRequired, PowerSetRequest};
    use windows_sys::Win32::System::Threading::{POWER_REQUEST_CONTEXT_SIMPLE_STRING, REASON_CONTEXT, REASON_CONTEXT_0};

    /// `POWER_REQUEST_CONTEXT_VERSION`.
    const CONTEXT_VERSION: u32 = 0;

    /// Dropped, it lets go; Windows does as much if the app dies.
    pub struct Hold(HANDLE);

    impl Hold {
        pub fn take() -> io::Result<Self> {
            let mut reason: Vec<u16> = "Agents are working\0".encode_utf16().collect();
            let context = REASON_CONTEXT {
                Version: CONTEXT_VERSION,
                Flags: POWER_REQUEST_CONTEXT_SIMPLE_STRING,
                Reason: REASON_CONTEXT_0 {
                    SimpleReasonString: reason.as_mut_ptr(),
                },
            };
            // SAFETY: `context` and the string it points at outlive the call,
            // which copies them.
            let handle = unsafe { PowerCreateRequest(&context) };
            if handle.is_null() || handle == INVALID_HANDLE_VALUE {
                return Err(io::Error::last_os_error());
            }
            let hold = Self(handle);
            // SAFETY: the handle is the request just made.
            if unsafe { PowerSetRequest(hold.0, PowerRequestSystemRequired) } == 0 {
                return Err(io::Error::last_os_error());
            }
            Ok(hold)
        }
    }

    impl Drop for Hold {
        fn drop(&mut self) {
            // SAFETY: the handle is ours, and closed only here. Closing it
            // clears the request.
            unsafe { CloseHandle(self.0) };
        }
    }
}

/// `caffeinate`, which holds off idle sleep (`-i`) until it's killed, or the
/// app is gone (`-w`).
#[cfg(target_os = "macos")]
mod imp {
    use std::io;
    use std::process::{Child, Command, Stdio};

    pub struct Hold(Child);

    impl Hold {
        pub fn take() -> io::Result<Self> {
            Command::new("/usr/bin/caffeinate")
                .args(["-i", "-w", &std::process::id().to_string()])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .map(Self)
        }
    }

    impl Drop for Hold {
        fn drop(&mut self) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
mod imp {
    use std::io;

    pub struct Hold;

    impl Hold {
        pub fn take() -> io::Result<Self> {
            Err(io::ErrorKind::Unsupported.into())
        }
    }
}

#[cfg(test)]
mod tests {
    use vespcode_proto::{BackgroundTask, SecretRequest};

    use super::*;

    fn session(id: &str, change: impl FnOnce(&mut Session)) -> Signal {
        let mut session = Session::new(id);
        change(&mut session);
        Signal::Chats(ChatsUpdate::Session { session })
    }

    fn working(id: &str, working: bool) -> Signal {
        session(id, |s| s.working = working)
    }

    fn task(kind: BackgroundTaskKind) -> BackgroundTask {
        BackgroundTask {
            id: "t".into(),
            kind,
            description: String::new(),
            tool_call_id: None,
            agent_type: None,
            output_file: None,
        }
    }

    fn enabled(now: Instant) -> Watch {
        let mut watch = Watch::default();
        watch.on_signal(Signal::Enabled(true), now);
        watch
    }

    #[test]
    fn holds_while_any_agent_works_and_a_grace_after() {
        let now = Instant::now();
        let mut watch = enabled(now);
        assert!(!watch.wants_hold(now));
        watch.on_signal(working("a", true), now);
        watch.on_signal(working("b", true), now);
        watch.on_signal(working("a", false), now);
        assert!(watch.wants_hold(now + GRACE * 10));
        watch.on_signal(Signal::Chats(ChatsUpdate::Removed { id: "b".into() }), now);
        assert!(watch.wants_hold(now + GRACE / 2));
        // Work again within the grace: no release at its end.
        watch.on_signal(working("a", true), now + GRACE / 2);
        assert!(watch.wants_hold(now + GRACE * 2));
        watch.on_signal(working("a", false), now + GRACE * 2);
        // Idle chats' updates don't stretch it.
        watch.on_signal(working("c", false), now + GRACE * 2 + GRACE / 2);
        assert!(!watch.wants_hold(now + GRACE * 3));
        assert_eq!(watch.release_at(), None);
    }

    #[test]
    fn the_setting_applies_at_once() {
        let now = Instant::now();
        let mut watch = Watch::default();
        watch.on_signal(working("a", true), now);
        assert!(!watch.wants_hold(now));
        watch.on_signal(Signal::Enabled(true), now);
        assert!(watch.wants_hold(now));
        watch.on_signal(Signal::Enabled(false), now);
        assert!(!watch.wants_hold(now));
    }

    #[test]
    fn waiting_on_the_user_and_background_commands_dont_count() {
        let on = |change: fn(&mut Session)| {
            let now = Instant::now();
            let mut watch = enabled(now);
            watch.on_signal(session("a", change), now);
            watch.wants_hold(now)
        };
        assert!(!on(|s| (s.working, s.asking) = (true, true)));
        assert!(!on(|s| {
            s.working = true;
            s.secrets.push(SecretRequest {
                id: "r".into(),
                label: String::new(),
                reason: String::new(),
                placeholder: None,
            });
        }));
        assert!(!on(|s| s.tasks.push(task(BackgroundTaskKind::Shell))));
        assert!(on(|s| s.tasks.push(task(BackgroundTaskKind::Agent))));
    }

    #[cfg(any(windows, target_os = "macos"))]
    #[test]
    fn the_system_grants_a_hold() {
        drop(imp::Hold::take().unwrap());
    }
}
