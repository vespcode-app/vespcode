//! Codex's models. The list depends on the account, so it comes from the
//! CLI: `model/list` on an app-server (kept a while, refreshed in the
//! background), and until that answers, the CLI's own cache
//! (`$CODEX_HOME/models_cache.json`), read without starting anything.

use std::path::{Path, PathBuf};
use std::time::Duration;

use vespcode_proto::{Model, ReasoningLevel};
use serde_json::{Value, json};

use super::rpc;
use crate::cli;
use crate::models::{Cache, Models, fast_mode_option};

const LIST_TIMEOUT: Duration = Duration::from_secs(30);

/// Codex's service tier that fast mode picks.
pub(super) const FAST_TIER: &str = "fast";

/// The models as last listed, else as the CLI's own cache has them.
pub(super) fn models(cache: &Cache) -> Option<Models> {
    cache.listed().or_else(from_cache)
}

/// Lists them again in the background when the last answer is old.
pub(super) fn refresh(cache: &Cache, exe: &Path) {
    cache.refresh(exe, "codex", |exe| async move { list(&exe).await });
}

/// Every page of `model/list`.
async fn list(exe: &Path) -> Result<Models, String> {
    let work = async {
        let server = rpc::start(exe, None).await.map_err(|e| e.to_string())?;
        let mut data = Vec::new();
        let mut cursor: Option<String> = None;
        loop {
            let result = server.client.request("model/list", json!({ "cursor": cursor })).await?;
            data.extend(result["data"].as_array().cloned().unwrap_or_default());
            cursor = result["nextCursor"].as_str().map(str::to_owned);
            if cursor.is_none() {
                break;
            }
        }
        server.shut_down();
        Ok(from_list(&data))
    };
    tokio::time::timeout(LIST_TIMEOUT, work)
        .await
        .map_err(|_| "codex didn't list its models".to_owned())?
}

/// A `model/list` answer's `data`.
fn from_list(data: &[Value]) -> Models {
    let mut out = Models::default();
    for entry in data {
        if entry["hidden"].as_bool() == Some(true) {
            continue;
        }
        let Some(id) = str_field(entry, "id").or_else(|| str_field(entry, "model")) else {
            continue;
        };
        let efforts = entry["supportedReasoningEfforts"]
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_default()
            .iter()
            .filter_map(|e| str_field(e, "reasoningEffort"));
        if entry["isDefault"].as_bool() == Some(true) {
            out.default = Some(id.to_owned());
        }
        // Older catalogs name their tiers only in the deprecated list.
        let mut tiers = entry["serviceTiers"].clone();
        if tiers.as_array().is_none_or(Vec::is_empty) {
            let legacy = entry["additionalSpeedTiers"].as_array().cloned().unwrap_or_default();
            tiers = legacy.iter().filter_map(Value::as_str).map(|id| json!({ "id": id })).collect();
        }
        out.models.push(model(
            id,
            str_field(entry, "displayName"),
            str_field(entry, "description"),
            efforts,
            &tiers,
        ));
    }
    if out.default.is_none() {
        out.default = out.models.first().map(|m| m.id.clone());
    }
    out
}

/// The CLI's cache file: listed models, by its priority (the first is the
/// default, as `model/list` reports it).
fn from_cache() -> Option<Models> {
    let text = std::fs::read_to_string(codex_home()?.join("models_cache.json")).ok()?;
    parse_cache(&serde_json::from_str(&text).ok()?)
}

fn parse_cache(json: &Value) -> Option<Models> {
    let mut entries: Vec<&Value> = json["models"]
        .as_array()?
        .iter()
        .filter(|m| str_field(m, "visibility") == Some("list"))
        .collect();
    entries.sort_by_key(|m| m["priority"].as_i64().unwrap_or(i64::MAX));
    let models: Vec<Model> = entries
        .iter()
        .filter_map(|m| {
            let efforts = m["supported_reasoning_levels"]
                .as_array()
                .map(Vec::as_slice)
                .unwrap_or_default()
                .iter()
                .filter_map(|e| str_field(e, "effort"));
            Some(model(
                str_field(m, "slug")?,
                str_field(m, "display_name"),
                str_field(m, "description"),
                efforts,
                &m["service_tiers"],
            ))
        })
        .collect();
    (!models.is_empty()).then(|| Models {
        default: models.first().map(|m| m.id.clone()),
        models,
    })
}

/// `$CODEX_HOME`, else `~/.codex`.
pub(super) fn codex_home() -> Option<PathBuf> {
    match std::env::var_os("CODEX_HOME").filter(|d| !d.is_empty()) {
        Some(dir) => Some(dir.into()),
        None => Some(cli::home_dir()?.join(".codex")),
    }
}

fn model<'a>(
    id: &str,
    label: Option<&str>,
    description: Option<&str>,
    efforts: impl Iterator<Item = &'a str>,
    tiers: &Value,
) -> Model {
    // `none`, `minimal` and the like are no level.
    let mut reasoning_levels: Vec<ReasoningLevel> = efforts.filter_map(ReasoningLevel::parse).collect();
    reasoning_levels.sort();
    reasoning_levels.dedup();
    let fast = tiers
        .as_array()
        .is_some_and(|tiers| tiers.iter().any(|t| str_field(t, "id") == Some(FAST_TIER)));
    Model {
        id: id.to_owned(),
        label: label.filter(|l| !l.is_empty()).unwrap_or(id).to_owned(),
        description: description.filter(|d| !d.is_empty()).map(str::to_owned),
        reasoning_levels,
        options: if fast { vec![fast_mode_option()] } else { Vec::new() },
    }
}

fn str_field<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    value.get(key).and_then(Value::as_str)
}

#[cfg(test)]
mod tests {
    use vespcode_proto::ChatConfig;

    use super::*;

    #[test]
    fn lists_visible_models_with_their_levels() {
        let data = json!([
            {"id": "gpt-6-luna", "displayName": "GPT-6-Luna", "description": "Fast", "hidden": false,
             "supportedReasoningEfforts": [{"reasoningEffort": "low"}, {"reasoningEffort": "ultra"}, {"reasoningEffort": "max"}],
             "isDefault": true, "serviceTiers": [{"id": "fast", "name": "Fast", "description": ""}]},
            {"id": "secret", "displayName": "S", "hidden": true, "supportedReasoningEfforts": [], "isDefault": false, "serviceTiers": []},
            {"id": "old", "displayName": "Old", "hidden": false, "supportedReasoningEfforts": [], "isDefault": false,
             "serviceTiers": [], "additionalSpeedTiers": ["fast"]},
        ]);
        let models = from_list(data.as_array().unwrap());
        assert_eq!(models.default.as_deref(), Some("gpt-6-luna"));
        assert_eq!(models.models.len(), 2);
        assert_eq!(models.models[1].options[0].id, ChatConfig::FAST_MODE);
        let m = &models.models[0];
        assert_eq!(m.reasoning_levels, [ReasoningLevel::Low, ReasoningLevel::Max]);
        assert_eq!(m.options[0].id, ChatConfig::FAST_MODE);
    }

    #[test]
    fn the_cli_cache_lists_by_priority() {
        let json = json!({"models": [
            {"slug": "b", "display_name": "B", "visibility": "list", "priority": 2, "supported_reasoning_levels": [{"effort": "high"}], "service_tiers": []},
            {"slug": "h", "visibility": "hide", "priority": 0},
            {"slug": "a", "display_name": "A", "visibility": "list", "priority": 1, "supported_reasoning_levels": [], "service_tiers": []},
        ]});
        let models = parse_cache(&json).unwrap();
        assert_eq!(models.default.as_deref(), Some("a"));
        assert_eq!(models.models.iter().map(|m| m.id.as_str()).collect::<Vec<_>>(), ["a", "b"]);
        assert_eq!(models.get("b").unwrap().reasoning_levels, [ReasoningLevel::High]);
    }
}
