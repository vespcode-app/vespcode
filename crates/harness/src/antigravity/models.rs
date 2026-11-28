//! Antigravity's models. The list depends on the account, so it comes from
//! the CLI: `agy models` (kept a while, refreshed in the background), which
//! lists each thinking level as its own model (`gemini-3.8-flash-low`). A
//! session takes the family (`gemini-3.8-flash`) as its `model` and the level
//! (by its name) as its `thought_level`, so variants fold into one model with
//! levels.

use std::path::Path;
use std::time::Duration;

use vespcode_proto::{Model, ReasoningLevel};

use crate::cli;
use crate::models::{Cache, Models};

const LIST_TIMEOUT: Duration = Duration::from_secs(30);

/// Lists them again in the background when the last answer is old.
pub(super) fn refresh(cache: &Cache, exe: &Path) {
    cache.refresh(exe, "agy", |exe| async move { list(&exe).await });
}

/// `agy models`, once ACP says the CLI is signed in: signed out, it would
/// start Google's sign-in in the browser by itself.
async fn list(exe: &Path) -> Result<Models, String> {
    if !super::provider::signed_in(exe).await.map_err(|e| e.to_string())? {
        return Ok(Models::default());
    }
    let mut cmd = cli::captured(super::command(exe));
    cmd.arg("models").kill_on_drop(true);
    if let Some(home) = cli::home_dir() {
        cmd.current_dir(home);
    }
    let child = cmd.spawn().map_err(|e| e.to_string())?;
    let out = tokio::time::timeout(LIST_TIMEOUT, child.wait_with_output())
        .await
        .map_err(|_| "agy didn't list its models".to_owned())?
        .map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_owned());
    }
    Ok(parse(&String::from_utf8_lossy(&out.stdout)))
}

/// `agy models`' lines (`id<TAB>Name (Level)`), in its order. Variants that
/// differ only by a level suffix fold into one model; a lone id ending in
/// one (`gpt-oss-120b-medium`) stays whole, as sessions list it.
pub(super) fn parse(text: &str) -> Models {
    let rows: Vec<(&str, &str)> = text
        .lines()
        .filter_map(|line| {
            let (id, name) = line.split_once('\t')?;
            let id = id.trim();
            (!id.is_empty() && !id.contains(' ')).then_some((id, name.trim()))
        })
        .collect();
    let split = |id: &str| -> Option<(String, ReasoningLevel)> {
        let (family, suffix) = id.rsplit_once('-')?;
        Some((family.to_owned(), ReasoningLevel::parse(suffix)?))
    };
    let siblings = |family: &str| rows.iter().filter(|(id, _)| split(id).is_some_and(|(f, _)| f == family)).count();

    let mut out = Models::default();
    for (id, name) in &rows {
        let (family, level) = match split(id) {
            Some((family, level)) if siblings(&family) > 1 => (family, Some(level)),
            _ => ((*id).to_owned(), None),
        };
        if let Some(model) = out.models.iter_mut().find(|m| m.id == family) {
            if let Some(level) = level
                && !model.reasoning_levels.contains(&level)
            {
                model.reasoning_levels.push(level);
                model.reasoning_levels.sort();
            }
            continue;
        }
        let label = match level {
            // "Gemini 3.8 Flash (High)" names the family "Gemini 3.8 Flash".
            Some(_) => name.rsplit_once(" (").map_or(*name, |(base, _)| base),
            None => name,
        };
        out.models.push(Model {
            id: family,
            label: if label.is_empty() { (*id).to_owned() } else { label.to_owned() },
            description: None,
            reasoning_levels: level.into_iter().collect(),
            options: Vec::new(),
        });
    }
    out.default = out.models.first().map(|m| m.id.clone());
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const LISTED: &str = "Fetching available models...\n\
        gemini-4-hydrogen-high\tGemini 4 Hydrogen (High)\n\
        gemini-4-hydrogen-xhigh\tGemini 4 Hydrogen (XHigh)\n\
        gemini-4-hydrogen-medium\tGemini 4 Hydrogen (Medium)\n\
        gemini-4-hydrogen-low\tGemini 4 Hydrogen (Low)\n\
        gemini-3.8-flash-high\tGemini 3.8 Flash (High)\n\
        gemini-3.8-flash-low\tGemini 3.8 Flash (Low)\n\
        claude-sonnet-4-6\tClaude Sonnet 4.6 (Thinking)\n\
        gpt-oss-120b-medium\tGPT-OSS 120B (Medium)\n";

    #[test]
    fn variants_fold_into_families_with_levels() {
        use ReasoningLevel::*;
        let models = parse(LISTED);
        let ids: Vec<&str> = models.models.iter().map(|m| m.id.as_str()).collect();
        assert_eq!(
            ids,
            ["gemini-4-hydrogen", "gemini-3.8-flash", "claude-sonnet-4-6", "gpt-oss-120b-medium"]
        );
        assert_eq!(models.default.as_deref(), Some("gemini-4-hydrogen"));
        let hydrogen = models.get("gemini-4-hydrogen").unwrap();
        assert_eq!(hydrogen.label, "Gemini 4 Hydrogen");
        assert_eq!(hydrogen.reasoning_levels, [Low, Medium, High, XHigh]);
        assert_eq!(models.get("gemini-3.8-flash").unwrap().reasoning_levels, [Low, High]);
        let gpt = models.get("gpt-oss-120b-medium").unwrap();
        assert_eq!(gpt.label, "GPT-OSS 120B (Medium)");
        assert!(gpt.reasoning_levels.is_empty());
        assert_eq!(models.get("claude-sonnet-4-6").unwrap().label, "Claude Sonnet 4.6 (Thinking)");
    }
}
