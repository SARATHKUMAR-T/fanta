//! "Always allow": things the user has said Fanta may do without asking again,
//! such as opening an app or a website. Deleting or overwriting is never
//! remembered (those actions offer no scope), and neither is sending messages.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Manager};

use crate::{db, AppState};

const KEY: &str = "grants";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Grant {
    /// "app" (a desktop app or app CLI) or "site" (a website host).
    pub kind: String,
    /// What it matches: a lowercase app name, or a host without "www.".
    pub key: String,
    /// How the UI names it.
    pub label: String,
    #[serde(default)]
    pub created: String,
}

/// What "Always allow" would cover for one action.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub enum Scope {
    /// Remembered in the grants list.
    Grant(Grant),
    /// A plugin tool: remembered as that tool's "runs without asking" switch.
    PluginTool { plugin_tool: String, label: String },
}

impl Scope {
    pub fn label(&self) -> String {
        match self {
            Scope::Grant(g) => g.label.clone(),
            Scope::PluginTool { label, .. } => label.clone(),
        }
    }
}

/// The host of a URL, lowercased and without "www.", if it is a web address.
pub fn site(url: &str) -> Option<String> {
    let url = url.trim();
    let with_scheme = if url.contains("://") { url.to_string() } else { format!("https://{url}") };
    let parsed = reqwest::Url::parse(&with_scheme).ok()?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return None;
    }
    let host = parsed.host_str()?.to_lowercase();
    // A bare word ("netflix") isn't a site; it's probably an app name.
    if !host.contains('.') && host != "localhost" {
        return None;
    }
    Some(host.strip_prefix("www.").unwrap_or(&host).to_string())
}

fn site_grant(host: String) -> Scope {
    Scope::Grant(Grant { kind: "site".into(), label: host.clone(), key: host, created: String::new() })
}

fn app_grant(name: &str) -> Scope {
    Scope::Grant(Grant { kind: "app".into(), key: name.trim().to_lowercase(), label: name.trim().to_string(), created: String::new() })
}

/// What "Always allow" would cover for this tool call, if remembering is
/// allowed at all. `plugin_label` is set for plugin tools.
pub fn scope_for(tool: &str, args: &Value, plugin_label: Option<String>) -> Option<Scope> {
    let s = |k: &str| args[k].as_str().map(str::trim).filter(|v| !v.is_empty());
    if let Some(label) = plugin_label {
        // Going to a website is remembered per site; other actions per tool.
        if tool.ends_with("navigate") {
            return s("url").and_then(site).map(site_grant);
        }
        return Some(Scope::PluginTool { plugin_tool: tool.to_string(), label });
    }
    match tool {
        "open_app" => {
            let name = s("name")?;
            match site(name).filter(|_| name.contains('.') || name.contains("://")) {
                Some(host) => Some(site_grant(host)),
                // Local files aren't remembered: every file is different.
                None if name.starts_with('/') || name.starts_with('~') => None,
                None => Some(app_grant(name)),
            }
        }
        "run_app_cli" => s("app").map(app_grant),
        // Deleting, overwriting, sending messages, invites: always ask.
        _ => None,
    }
}

/// Whether an existing grant covers this scope. Sites also cover their subdomains.
pub fn covers(grants: &[Grant], scope: &Scope) -> bool {
    let Scope::Grant(want) = scope else { return false };
    grants.iter().any(|g| {
        g.kind == want.kind
            && (g.key == want.key || (g.kind == "site" && want.key.ends_with(&format!(".{}", g.key))))
    })
}

pub fn list(app: &AppHandle) -> Vec<Grant> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().unwrap();
    db::get_setting(&conn, KEY).ok().flatten().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

fn save(app: &AppHandle, grants: &[Grant]) -> anyhow::Result<()> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().unwrap();
    db::set_setting(&conn, KEY, &serde_json::to_string(grants)?)
}

pub fn allowed(app: &AppHandle, scope: &Scope) -> bool {
    covers(&list(app), scope)
}

pub fn add(app: &AppHandle, mut grant: Grant) -> anyhow::Result<()> {
    let mut grants = list(app);
    if covers(&grants, &Scope::Grant(grant.clone())) {
        return Ok(());
    }
    grant.created = db::now_ts();
    grants.push(grant);
    save(app, &grants)
}

pub fn remove(app: &AppHandle, kind: &str, key: &str) -> anyhow::Result<()> {
    let mut grants = list(app);
    grants.retain(|g| !(g.kind == kind && g.key == key));
    save(app, &grants)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn grant(kind: &str, key: &str) -> Grant {
        Grant { kind: kind.into(), key: key.into(), label: key.into(), created: String::new() }
    }

    #[test]
    fn sites_are_hosts_without_www() {
        assert_eq!(site("https://www.netflix.com/browse").as_deref(), Some("netflix.com"));
        assert_eq!(site("youtube.com/watch?v=1").as_deref(), Some("youtube.com"));
        assert_eq!(site("netflix"), None);
        assert_eq!(site("file:///etc/passwd"), None);
    }

    #[test]
    fn scopes_for_each_kind_of_action() {
        let s = |tool: &str, args: Value| scope_for(tool, &args, None);
        assert_eq!(s("open_app", json!({ "name": "https://www.netflix.com" })), Some(site_grant("netflix.com".into())));
        assert_eq!(s("open_app", json!({ "name": "Firefox" })), Some(app_grant("Firefox")));
        assert_eq!(s("open_app", json!({ "name": "~/notes.txt" })), None, "files aren't remembered");
        assert_eq!(s("run_app_cli", json!({ "app": "gimp", "args": [] })), Some(app_grant("gimp")));
        for never in ["run_command", "write_file", "teams_send_message", "create_event", "respond_to_event"] {
            assert_eq!(s(never, json!({})), None, "{never} always asks");
        }
        let plugin = |tool: &str, args: Value| scope_for(tool, &args, Some("Browser › click".into()));
        assert_eq!(plugin("browser__browser_navigate", json!({ "url": "https://www.netflix.com" })), Some(site_grant("netflix.com".into())));
        assert!(matches!(plugin("browser__browser_click", json!({})), Some(Scope::PluginTool { .. })));
    }

    #[test]
    fn grants_cover_matching_apps_and_subdomains() {
        let grants = vec![grant("site", "netflix.com"), grant("app", "firefox")];
        assert!(covers(&grants, &site_grant("netflix.com".into())));
        assert!(covers(&grants, &site_grant("help.netflix.com".into())));
        assert!(!covers(&grants, &site_grant("notnetflix.com".into())));
        assert!(covers(&grants, &app_grant("Firefox")));
        assert!(!covers(&grants, &app_grant("gimp")));
        assert!(!covers(&grants, &Scope::PluginTool { plugin_tool: "x".into(), label: "x".into() }));
    }
}
