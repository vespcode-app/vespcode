//! MCP elicitations (`mcpServer/elicitation/request`): a connector's or
//! plugin's "Allow …?" prompt, asked as an approval. Nothing here fills in a
//! form, so an accept answers its fields from the form itself: the option
//! that reads as "allow" (or "for this session"), a persistence flag, else
//! the field's default. A form that still lacks a required field is
//! cancelled rather than sent half-filled.
//!
//! ⚠ `decline` is the user's refusal, and Codex's browser plugin keeps it as
//! a site denial for the whole thread; `cancel` keeps nothing. So whatever
//! can't be answered here (a URL flow, a verification) is cancelled.

use serde_json::{Map, Value, json};
use vespcode_proto::ApprovalDecision;

/// Modes whose `requestedSchema` is a form.
pub(super) fn is_form(mode: &str) -> bool {
    matches!(mode, "form" | "openai/form" | "openaiForm")
}

/// The app the prompt is about: named in `_meta`, or in an "Allow ChatGPT to
/// use X?" message; else the server.
pub(super) fn app_name(params: &Value) -> String {
    let meta = &params["_meta"];
    let text = |v: &Value| v.as_str().map(str::trim).filter(|s| !s.is_empty()).map(str::to_owned);
    [
        &meta["app_name"],
        &meta["appName"],
        &meta["app"],
        &meta["target"]["app"],
        &meta["target"]["name"],
        &meta["tool_params"]["app_name"],
        &meta["tool_params"]["app"],
    ]
    .into_iter()
    .find_map(text)
    .or_else(|| {
        let message = params["message"].as_str()?.trim();
        let lower = message.to_ascii_lowercase();
        let prefix = "allow chatgpt to use ";
        (lower.starts_with(prefix) && message.ends_with('?'))
            .then(|| message[prefix.len()..message.len() - 1].trim().to_owned())
            .filter(|s| !s.is_empty())
    })
    .or_else(|| text(&meta["connector_name"]))
    .or_else(|| text(&meta["connectorName"]))
    .or_else(|| text(&params["serverName"]))
    .unwrap_or_else(|| "an MCP server".into())
}

/// Cancelled: nothing is kept about it.
pub(super) fn cancel() -> Value {
    json!({ "action": "cancel" })
}

/// The answer to an elicitation whose form is `schema` (null for none).
pub(super) fn response(schema: &Value, decision: ApprovalDecision) -> Value {
    let session = match decision {
        ApprovalDecision::Deny => return json!({ "action": "decline" }),
        ApprovalDecision::AllowSession => true,
        ApprovalDecision::Allow => false,
    };
    let form = schema["properties"].as_object();
    let mut content = Map::new();
    for (key, field) in form.into_iter().flatten() {
        let chosen = options(field).into_iter().find(|option| {
            let lasting = persistence(option);
            if session {
                lasting == Some(Persist::Session)
            } else {
                lasting.is_none() && reads_as_once(option)
            }
        });
        if let Some(option) = chosen {
            content.insert(key.clone(), json!(option));
        } else if field["type"].as_str() == Some("boolean") && is_persistence_field(key, field) {
            // Only "always" sets it; a session grant rides in `_meta`.
            content.insert(key.clone(), json!(false));
        } else if let Some(default) = field.get("default").filter(|d| !d.is_null()) {
            content.insert(key.clone(), default.clone());
        }
    }
    let missing = schema["required"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .any(|key| !content.contains_key(key));
    if missing {
        return cancel();
    }
    let mut answer = json!({ "action": "accept" });
    if session {
        answer["_meta"] = json!({ "persist": "session" });
    }
    if form.is_some() {
        answer["content"] = Value::Object(content);
    }
    answer
}

#[derive(PartialEq)]
enum Persist {
    Session,
    Always,
}

fn persistence(value: &str) -> Option<Persist> {
    let lower = value.to_lowercase();
    if lower.contains("session") {
        Some(Persist::Session)
    } else if ["always", "permanent", "forever", "persistent"].iter().any(|w| lower.contains(w)) {
        Some(Persist::Always)
    } else {
        None
    }
}

/// "accept", "allow", "approve" or "once", optionally "… once" / "… this time".
fn reads_as_once(value: &str) -> bool {
    let words: Vec<String> = value
        .trim()
        .to_lowercase()
        .split(|c: char| c == '_' || c == '-' || c.is_whitespace())
        .filter(|w| !w.is_empty())
        .map(str::to_owned)
        .collect();
    let Some((first, rest)) = words.split_first() else {
        return false;
    };
    if !matches!(first.as_str(), "once" | "accept" | "approve" | "allow") {
        return false;
    }
    let rest: Vec<&str> = rest.iter().map(String::as_str).collect();
    matches!(rest.as_slice(), [] | ["once"] | ["once", "only"] | ["this", "time"])
}

fn is_persistence_field(key: &str, field: &Value) -> bool {
    let text = |k: &str| field[k].as_str().unwrap_or_default();
    persistence(key).is_some()
        || key.eq_ignore_ascii_case("persist")
        || persistence(text("title")).is_some()
        || persistence(text("description")).is_some()
}

/// A field's choices: `oneOf` consts, else `enum` values.
fn options(field: &Value) -> Vec<&str> {
    if let Some(one_of) = field["oneOf"].as_array() {
        return one_of.iter().filter_map(|o| o["const"].as_str()).collect();
    }
    field["enum"].as_array().into_iter().flatten().filter_map(Value::as_str).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_the_app() {
        assert_eq!(app_name(&json!({"serverName": "codex_apps", "_meta": {"app_name": "Gmail"}})), "Gmail");
        assert_eq!(
            app_name(&json!({"serverName": "codex_apps", "message": "Allow ChatGPT to use Google Drive?"})),
            "Google Drive"
        );
        assert_eq!(app_name(&json!({"serverName": "docs", "message": "Proceed?"})), "docs");
    }

    #[test]
    fn fills_the_form_from_its_choices() {
        let schema = json!({
            "type": "object",
            "properties": {
                "choice": {"type": "string", "enum": ["deny", "allow_once", "allow_session", "always"]},
                "remember": {"type": "boolean", "title": "Always allow"},
                "note": {"type": "string", "default": "ok"}
            },
            "required": ["choice"]
        });
        assert_eq!(
            response(&schema, ApprovalDecision::Allow),
            json!({"action": "accept", "content": {"choice": "allow_once", "remember": false, "note": "ok"}})
        );
        assert_eq!(
            response(&schema, ApprovalDecision::AllowSession),
            json!({"action": "accept", "_meta": {"persist": "session"},
                   "content": {"choice": "allow_session", "remember": false, "note": "ok"}})
        );
        assert_eq!(response(&schema, ApprovalDecision::Deny), json!({"action": "decline"}));
    }

    #[test]
    fn a_form_it_cant_fill_is_cancelled() {
        let schema = json!({"properties": {"email": {"type": "string"}}, "required": ["email"]});
        assert_eq!(response(&schema, ApprovalDecision::Allow), cancel());
        // No form at all: a plain accept.
        assert_eq!(response(&Value::Null, ApprovalDecision::Allow), json!({"action": "accept"}));
    }

    #[test]
    fn once_words() {
        assert!(reads_as_once("Allow"));
        assert!(reads_as_once("approve_this_time"));
        assert!(reads_as_once("allow_once_only"));
        assert!(!reads_as_once("allowed"));
        assert!(!reads_as_once("deny"));
    }
}
