//! A provider's sign-in in progress (`claude.rs`, `codex.rs`,
//! `antigravity.rs`): what answers or cancels it, and how it ends, which the
//! page waits for with `*_sign_in_wait`.

use std::fmt::Display;
use std::future::Future;
use std::sync::Mutex;

use tokio::sync::oneshot;

pub const NONE_IN_PROGRESS: &str = "No sign-in is in progress.";

/// The sign-in in progress, if any; `C` is its CLI's handle on it.
pub struct SignIns<C> {
    control: Mutex<Option<C>>,
    outcome: Mutex<Option<oneshot::Receiver<Result<(), String>>>>,
}

impl<C> Default for SignIns<C> {
    fn default() -> Self {
        Self {
            control: Mutex::new(None),
            outcome: Mutex::new(None),
        }
    }
}

impl<C: Clone> SignIns<C> {
    /// Takes the sign-in in progress, to cancel it.
    pub fn take(&self) -> Option<C> {
        self.control.lock().unwrap().take()
    }

    /// The sign-in in progress, to answer it.
    pub fn current(&self) -> Option<C> {
        self.control.lock().unwrap().clone()
    }

    /// Keeps `control` as the sign-in in progress; `finish` runs on its own,
    /// and [`SignIns::wait`] hears how it ends.
    pub fn begin<E: Display + 'static>(&self, control: C, finish: impl Future<Output = Result<(), E>> + Send + 'static) {
        *self.control.lock().unwrap() = Some(control);
        let (tx, rx) = oneshot::channel();
        tauri::async_runtime::spawn(async move {
            let _ = tx.send(finish.await.map_err(crate::err));
        });
        *self.outcome.lock().unwrap() = Some(rx);
    }

    /// Waits for the sign-in in progress to finish.
    pub async fn wait(&self) -> Result<(), String> {
        let Some(rx) = self.outcome.lock().unwrap().take() else {
            return Err(NONE_IN_PROGRESS.into());
        };
        let outcome = rx.await.unwrap_or_else(|_| Err("Sign-in ended.".into()));
        self.control.lock().unwrap().take();
        outcome
    }
}
