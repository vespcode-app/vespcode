//! What webviews are following (a task's output, a folder's files), by
//! watch id. Dropping a watch's value ends it; a webview's watches end when
//! its page reloads, since their channels die with it.

use std::collections::HashMap;
use std::sync::Mutex;
use std::sync::atomic::{AtomicU32, Ordering};

pub struct WatchList<T> {
    next: AtomicU32,
    /// Each watch, with the webview that opened it.
    live: Mutex<HashMap<u32, (String, T)>>,
}

impl<T> Default for WatchList<T> {
    fn default() -> Self {
        Self {
            next: AtomicU32::new(0),
            live: Mutex::new(HashMap::new()),
        }
    }
}

impl<T> WatchList<T> {
    /// Keeps `watch`, opened by webview `owner`; returns its id.
    pub fn add(&self, owner: &str, watch: T) -> u32 {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        self.live.lock().unwrap().insert(id, (owner.to_owned(), watch));
        id
    }

    pub fn remove(&self, id: u32) {
        self.live.lock().unwrap().remove(&id);
    }

    /// Ends the watches `owner` opened.
    pub fn stop_owned_by(&self, owner: &str) {
        self.live.lock().unwrap().retain(|_, (by, _)| by != owner);
    }
}
