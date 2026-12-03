//! What the Agent Client Protocol harnesses ([`crate::antigravity`],
//! [`crate::grok`]) share: VespCode's MCP server as a session's
//! `mcpServers`, a session's `configOptions`, and answers to
//! `session/request_permission`.

use serde_json::{Value, json};
use vespcode_proto::{ApprovalDecision, McpServer};

use crate::jsonrpc::Client;

/// `session/new`'s and `session/resume`'s `mcpServers`: VespCode's own
/// server, launched over stdio.
pub(crate) fn mcp_servers(mcp: Option<&McpServer>) -> Value {
    let Some(mcp) = mcp else {
        return json!([]);
    };
    let env: Vec<Value> = mcp
        .env
        .iter()
        .map(|(name, value)| json!({ "name": name, "value": value }))
        .collect();
    json!([{ "name": mcp.name, "command": mcp.command, "args": mcp.args, "env": env }])
}

/// The select `config_id`'s current value and its choices, from
/// `configOptions`.
pub(crate) fn config_option<'a>(options: &'a Value, config_id: &str) -> Option<(&'a str, Vec<&'a str>)> {
    let option = options.as_array()?.iter().find(|o| o["id"].as_str() == Some(config_id))?;
    let values = option["options"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default()
        .iter()
        .flat_map(|o| match o["options"].as_array() {
            // A group of choices.
            Some(group) => group.iter().filter_map(|g| g["value"].as_str()).collect::<Vec<_>>(),
            None => o["value"].as_str().into_iter().collect(),
        })
        .collect();
    Some((option["currentValue"].as_str().unwrap_or_default(), values))
}

/// `session/set_config_option` on one session, keeping its `configOptions`
/// current: a new model brings its own thinking levels.
pub(crate) struct SetOption<'a> {
    pub client: &'a Client,
    pub session_id: &'a str,
}

impl SetOption<'_> {
    pub(crate) async fn apply(&self, options: &mut Value, config_id: &str, value: &str) -> Result<(), String> {
        let params = json!({ "sessionId": self.session_id, "configId": config_id, "value": value });
        let result = self.client.request("session/set_config_option", params).await?;
        if result["configOptions"].is_array() {
            *options = result["configOptions"].clone();
        }
        Ok(())
    }
}

/// A permission option's name, else its id.
pub(crate) fn option_name(option: &Value) -> Option<&str> {
    option["name"]
        .as_str()
        .map(str::trim)
        .filter(|n| !n.is_empty())
        .or_else(|| option["optionId"].as_str())
}

pub(crate) fn selected(option_id: &str) -> Value {
    json!({ "outcome": { "outcome": "selected", "optionId": option_id } })
}

pub(crate) fn cancelled() -> Value {
    json!({ "outcome": { "outcome": "cancelled" } })
}

/// The permission option that carries `decision`, by its kind; with none
/// to pick, the request is cancelled.
pub(crate) fn choose(options: &[Value], decision: ApprovalDecision) -> Value {
    let kinds: &[&str] = match decision {
        ApprovalDecision::Allow => &["allow_once", "allow_always"],
        ApprovalDecision::AllowSession => &["allow_always", "allow_once"],
        ApprovalDecision::Deny => &["reject_once", "reject_always"],
    };
    kinds
        .iter()
        .find_map(|kind| {
            options
                .iter()
                .find(|o| o["kind"].as_str() == Some(kind))
                .and_then(|o| o["optionId"].as_str())
        })
        .map_or_else(cancelled, selected)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decisions_pick_options_by_kind() {
        let options = vec![
            json!({ "optionId": "allow", "name": "Allow", "kind": "allow_once" }),
            json!({ "optionId": "deny", "name": "Deny", "kind": "reject_once" }),
        ];
        assert_eq!(choose(&options, ApprovalDecision::Allow), selected("allow"));
        assert_eq!(choose(&options, ApprovalDecision::AllowSession), selected("allow"));
        assert_eq!(choose(&options, ApprovalDecision::Deny), selected("deny"));
        assert_eq!(choose(&[], ApprovalDecision::Allow), cancelled());
    }

    #[test]
    fn mcp_server_rides_as_stdio() {
        let mcp = McpServer {
            name: "vespcode".into(),
            command: "/opt/vespcode".into(),
            args: vec!["mcp".into()],
            env: [("VESPCODE_CHAT_ID".to_owned(), "c1".to_owned())].into(),
        };
        assert_eq!(
            mcp_servers(Some(&mcp)),
            json!([{ "name": "vespcode", "command": "/opt/vespcode", "args": ["mcp"],
                     "env": [{ "name": "VESPCODE_CHAT_ID", "value": "c1" }] }])
        );
        assert_eq!(mcp_servers(None), json!([]));
    }

    #[test]
    fn config_options_read_their_choices() {
        let options = json!([
            { "id": "model", "currentValue": "gemini-4-hydrogen", "type": "select",
              "options": [{ "value": "gemini-4-hydrogen" }, { "value": "gemini-3.8-flash" }] },
            { "id": "thought_level", "currentValue": "high", "type": "select",
              "options": [{ "value": "low" }, { "value": "high" }] }
        ]);
        assert_eq!(
            config_option(&options, "model"),
            Some(("gemini-4-hydrogen", vec!["gemini-4-hydrogen", "gemini-3.8-flash"]))
        );
        assert_eq!(config_option(&options, "thought_level").unwrap().1, ["low", "high"]);
        assert_eq!(config_option(&options, "mode"), None);
    }
}
