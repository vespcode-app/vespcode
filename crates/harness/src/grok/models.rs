//! Grok's models. The list depends on the account, so it comes from the
//! CLI: `initialize`'s `_meta.modelState` (kept a while, refreshed in the
//! background), each model with the efforts it takes.

use std::path::Path;
use std::time::Duration;

use serde_json::Value;
use vespcode_proto::{Model, ReasoningLevel};

use crate::cli;
use crate::models::{Cache, Models};

const LIST_TIMEOUT: Duration = Duration::from_secs(30);

/// Lists them again in the background when the last answer is old.
pub(super) fn refresh(cache: &Cache, exe: &Path) {
    cache.refresh(exe, "grok", |exe| async move { list(&exe).await });
}

/// What an agent started in the home folder says it offers.
async fn list(exe: &Path) -> Result<Models, String> {
    let (server, info) = tokio::time::timeout(LIST_TIMEOUT, super::acp::start(exe, cli::home_dir().as_deref()))
        .await
        .map_err(|_| "grok agent didn't start".to_owned())?
        .map_err(|e| e.to_string())?;
    server.shut_down();
    Ok(parse(&info["_meta"]["modelState"]))
}

/// The models a `modelState` lists, in its order; the current one is the
/// default.
pub(super) fn parse(state: &Value) -> Models {
    let models: Vec<Model> = state["availableModels"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default()
        .iter()
        .filter_map(|m| {
            let id = m["modelId"].as_str().map(str::trim).filter(|i| !i.is_empty())?;
            let meta = &m["_meta"];
            let mut reasoning_levels: Vec<ReasoningLevel> = if meta["supportsReasoningEffort"].as_bool() == Some(false) {
                Vec::new()
            } else {
                meta["reasoningEfforts"]
                    .as_array()
                    .map(Vec::as_slice)
                    .unwrap_or_default()
                    .iter()
                    .filter_map(|e| ReasoningLevel::parse(e["value"].as_str().or_else(|| e["id"].as_str())?))
                    .collect()
            };
            reasoning_levels.sort();
            reasoning_levels.dedup();
            Some(Model {
                id: id.to_owned(),
                label: m["name"]
                    .as_str()
                    .map(str::trim)
                    .filter(|n| !n.is_empty())
                    .unwrap_or(id)
                    .to_owned(),
                description: m["description"]
                    .as_str()
                    .map(str::trim)
                    .filter(|d| !d.is_empty())
                    .map(str::to_owned),
                reasoning_levels,
                options: Vec::new(),
            })
        })
        .collect();
    let current = state["currentModelId"].as_str().filter(|c| models.iter().any(|m| m.id == *c));
    Models {
        default: current.map(str::to_owned).or_else(|| models.first().map(|m| m.id.clone())),
        models,
    }
}

/// How many tokens `model`'s context holds, as a `modelState` says.
pub(super) fn context_window(state: &Value, model: &str) -> Option<u64> {
    state["availableModels"]
        .as_array()?
        .iter()
        .find(|m| m["modelId"].as_str() == Some(model))?["_meta"]["totalContextTokens"]
        .as_u64()
        .filter(|t| *t > 0)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    /// As grok 1.0.100's `initialize` lists them.
    fn state() -> Value {
        let efforts = |levels: &[&str]| -> Value {
            levels
                .iter()
                .map(|l| json!({ "id": l, "value": l, "label": l, "default": *l == "high" }))
                .collect()
        };
        json!({
            "currentModelId": "grok-4.7",
            "availableModels": [
                { "modelId": "grok-4.7", "name": "Grok 4.7", "description": "SpaceXAI's latest frontier model",
                  "_meta": { "totalContextTokens": 256000, "supportsReasoningEffort": true,
                             "reasoningEfforts": efforts(&["xhigh", "high", "medium", "low"]) } },
                { "modelId": "grok-4.7-build-fast", "name": "Grok 4.7 Fast", "description": "Fast variant. 2x the price.",
                  "_meta": { "totalContextTokens": 256000, "supportsReasoningEffort": true,
                             "reasoningEfforts": efforts(&["xhigh", "high", "medium", "low"]) } },
                { "modelId": "grok-4.5", "name": "Grok 4.5",
                  "_meta": { "totalContextTokens": 256000, "supportsReasoningEffort": true,
                             "reasoningEfforts": efforts(&["high", "medium", "low"]) } },
                { "modelId": "grok-code-fast", "name": "Grok Code Fast",
                  "_meta": { "supportsReasoningEffort": false } }
            ]
        })
    }

    #[test]
    fn models_come_with_their_efforts() {
        use ReasoningLevel::*;
        let models = parse(&state());
        let ids: Vec<&str> = models.models.iter().map(|m| m.id.as_str()).collect();
        assert_eq!(ids, ["grok-4.7", "grok-4.7-build-fast", "grok-4.5", "grok-code-fast"]);
        assert_eq!(models.default.as_deref(), Some("grok-4.7"));
        let latest = models.get("grok-4.7").unwrap();
        assert_eq!(latest.label, "Grok 4.7");
        assert_eq!(latest.description.as_deref(), Some("SpaceXAI's latest frontier model"));
        assert_eq!(latest.reasoning_levels, [Low, Medium, High, XHigh]);
        assert_eq!(models.get("grok-4.5").unwrap().reasoning_levels, [Low, Medium, High]);
        assert!(models.get("grok-code-fast").unwrap().reasoning_levels.is_empty());
    }

    #[test]
    fn windows_are_per_model() {
        assert_eq!(context_window(&state(), "grok-4.5"), Some(256000));
        assert_eq!(context_window(&state(), "grok-code-fast"), None);
        assert_eq!(context_window(&state(), "nope"), None);
    }
}
