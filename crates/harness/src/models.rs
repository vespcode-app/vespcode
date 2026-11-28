//! What the harnesses' model lists share: a list asked of the CLI and kept a
//! while, fitting a reasoning level to a model's, and fast mode.

use std::future::Future;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use vespcode_proto::{Catalog, ChatConfig, Model, ModelOption, ModelOptionChoice, ReasoningLevel};

/// How long a listing is used before it's asked again.
const TTL: Duration = Duration::from_secs(10 * 60);

/// The models and which one is the default.
#[derive(Debug, Clone, Default, PartialEq)]
pub(crate) struct Models {
    pub models: Vec<Model>,
    pub default: Option<String>,
}

impl Models {
    pub(crate) fn get(&self, id: &str) -> Option<&Model> {
        self.models.iter().find(|m| m.id == id)
    }

    /// The catalog these make, `installed` or not.
    pub(crate) fn catalog(self, installed: bool) -> Catalog {
        Catalog {
            installed,
            models: self.models,
            default_model: self.default,
        }
    }
}

/// The last listing, shared by every run.
#[derive(Clone, Default)]
pub(crate) struct Cache(Arc<Mutex<CacheState>>);

#[derive(Default)]
struct CacheState {
    listed: Option<(Instant, Models)>,
    refreshing: bool,
}

impl Cache {
    /// The models as last listed.
    pub(crate) fn listed(&self) -> Option<Models> {
        self.0.lock().unwrap().listed.as_ref().map(|(_, m)| m.clone())
    }

    /// Lists them again with `list` in the background once the last listing
    /// is older than [`TTL`]; a failure is logged under `tag`. Outside a
    /// tokio runtime it does nothing.
    pub(crate) fn refresh<F, Fut>(&self, exe: &Path, tag: &'static str, list: F)
    where
        F: FnOnce(PathBuf) -> Fut,
        Fut: Future<Output = Result<Models, String>> + Send + 'static,
    {
        let Ok(runtime) = tokio::runtime::Handle::try_current() else {
            return;
        };
        {
            let mut state = self.0.lock().unwrap();
            let fresh = state.listed.as_ref().is_some_and(|(at, _)| at.elapsed() < TTL);
            if fresh || state.refreshing {
                return;
            }
            state.refreshing = true;
        }
        let cache = self.clone();
        let listing = list(exe.to_owned());
        runtime.spawn(async move {
            let listed = listing.await;
            let mut state = cache.0.lock().unwrap();
            state.refreshing = false;
            match listed {
                Ok(models) if !models.models.is_empty() => state.listed = Some((Instant::now(), models)),
                Ok(_) => {}
                Err(error) => eprintln!("[{tag}] listing models: {error}"),
            }
        });
    }
}

/// `level` if offered, else the next higher one offered, else the highest;
/// `None` (the model's default) when it offers none. `offered` is sorted.
pub(crate) fn closest_level(offered: &[ReasoningLevel], level: ReasoningLevel) -> Option<ReasoningLevel> {
    offered
        .iter()
        .copied()
        .find(|l| *l >= level)
        .or_else(|| offered.last().copied())
}

/// The fast mode option ([`ChatConfig::FAST_MODE`]), off unless picked.
pub(crate) fn fast_mode_option() -> ModelOption {
    let choice = |id: &str, label: &str| ModelOptionChoice {
        id: id.into(),
        label: label.into(),
    };
    ModelOption {
        id: ChatConfig::FAST_MODE.into(),
        label: "Fast mode".into(),
        choices: vec![choice("off", "Off"), choice("on", "On")],
        default_choice: "off".into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn levels_snap_to_what_is_offered() {
        use ReasoningLevel::*;
        assert_eq!(closest_level(&[Low, Medium, High], Medium), Some(Medium));
        assert_eq!(closest_level(&[Medium, High], Low), Some(Medium));
        assert_eq!(closest_level(&[Low, High], Medium), Some(High));
        assert_eq!(closest_level(&[Low, Medium], Max), Some(Medium));
        assert_eq!(closest_level(&[], High), None);
    }
}
