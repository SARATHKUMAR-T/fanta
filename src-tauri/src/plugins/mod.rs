//! Plugin host: runs MCP servers listed in ~/.config/fanta/mcp.json (same
//! `mcpServers` format as Claude Desktop / Cline) and offers their tools to the model.

pub mod mcp;

use serde::Serialize;
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, HashMap};
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

use crate::llm::Image;
use crate::{persona, AppState};
use mcp::{Connection, Event, McpTool};

/// npx/uvx may download the server on first start.
const INIT_TIMEOUT: Duration = Duration::from_secs(120);
const CALL_TIMEOUT: Duration = Duration::from_secs(120);
/// Small models get confused by many tools; below this, plugin tools always load.
const ALWAYS_LOAD_LIMIT: usize = 8;
/// Tool output beyond this is cut so it fits the model's context. Cloud models
/// get more room: a browser page snapshot alone is often 10k+ characters.
const MAX_RESULT_CHARS: usize = 4000;
const MAX_CLOUD_RESULT_CHARS: usize = 24000;
const SEP: &str = "__";
/// A plugin that hasn't been used for this long is stopped; it wakes on its next call.
const IDLE_STOP: Duration = Duration::from_secs(10 * 60);

pub fn result_limit(cloud: bool) -> usize {
    if cloud {
        MAX_CLOUD_RESULT_CHARS
    } else {
        MAX_RESULT_CHARS
    }
}

/// Fanta's own desktop-control MCP server (AT-SPI + screenshots), written to the
/// config folder so the plugin entry can run it with the system python3.
const DESKTOP_SCRIPT: &str = include_str!("../../resources/desktop_mcp.py");

fn desktop_script_path() -> PathBuf {
    persona::config_dir().join("desktop_mcp.py")
}

/// Keeps the installed desktop script in step with this build.
fn write_desktop_script() -> anyhow::Result<()> {
    let path = desktop_script_path();
    if std::fs::read_to_string(&path).ok().as_deref() != Some(DESKTOP_SCRIPT) {
        std::fs::create_dir_all(persona::config_dir())?;
        std::fs::write(&path, DESKTOP_SCRIPT)?;
    }
    Ok(())
}

/// Adds the built-in "desktop" plugin: read and operate any accessible app window.
pub fn add_desktop() -> anyhow::Result<()> {
    write_desktop_script()?;
    let cmd = shell_words::join(["python3", &desktop_script_path().to_string_lossy()]);
    add("desktop", &cmd, "app, apps, window, screen, screenshot, click, button, desktop, editor, type, menu")
}

pub fn config_path() -> PathBuf {
    persona::config_dir().join("mcp.json")
}

#[derive(Debug, Clone, Default)]
struct ServerConfig {
    command: Option<String>,
    args: Vec<String>,
    env: HashMap<String, String>,
    url: Option<String>,
    disabled: bool,
    auto_approve: Vec<String>,
    /// Every tool runs without asking ("Auto" in Settings).
    auto_approve_all: bool,
    triggers: Vec<String>,
}

fn parse_server(v: &Value) -> ServerConfig {
    let strings = |k: &str| -> Vec<String> {
        v[k].as_array().into_iter().flatten().filter_map(Value::as_str).map(String::from).collect()
    };
    ServerConfig {
        command: v["command"].as_str().map(String::from),
        args: strings("args"),
        env: v["env"]
            .as_object()
            .map(|m| m.iter().filter_map(|(k, v)| Some((k.clone(), v.as_str()?.to_string()))).collect())
            .unwrap_or_default(),
        url: v["url"].as_str().or(v["serverUrl"].as_str()).map(String::from),
        disabled: v["disabled"].as_bool().unwrap_or(false),
        auto_approve: strings("autoApprove"),
        auto_approve_all: v["autoApproveAll"].as_bool().unwrap_or(false),
        triggers: strings("triggers"),
    }
}

/// Reads mcp.json as raw JSON so edits keep keys Fanta doesn't know about.
fn read_config() -> anyhow::Result<Value> {
    let path = config_path();
    if !path.exists() {
        write_config(&json!({ "mcpServers": {} }))?;
    }
    let text = std::fs::read_to_string(&path)?;
    let v: Value = serde_json::from_str(&text).map_err(|e| anyhow::anyhow!("mcp.json isn't valid JSON: {e}"))?;
    Ok(v)
}

fn write_config(v: &Value) -> anyhow::Result<()> {
    std::fs::create_dir_all(persona::config_dir())?;
    let path = config_path();
    std::fs::write(&path, serde_json::to_string_pretty(v)? + "\n")?;
    // May contain API tokens in `env`.
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600))?;
    }
    Ok(())
}

fn servers(v: &Value) -> BTreeMap<String, Value> {
    v["mcpServers"].as_object().map(|m| m.clone().into_iter().collect()).unwrap_or_default()
}

/// Tool names the model sees must match ^[a-zA-Z0-9_-]{1,64}$.
fn sanitize(s: &str) -> String {
    s.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' { c } else { '_' }).collect()
}

fn exposed_name(plugin: &str, tool: &str) -> String {
    let mut n = format!("{}{SEP}{}", sanitize(plugin), sanitize(tool));
    n.truncate(64);
    n
}

#[derive(Clone, Serialize)]
pub struct ToolInfo {
    pub name: String,
    pub description: String,
    pub read_only: bool,
    pub auto_approve: bool,
}

#[derive(Clone, Serialize)]
pub struct PluginInfo {
    pub name: String,
    /// "disabled", "sleeping", "starting", "running", "error"
    pub status: String,
    pub detail: Option<String>,
    pub command: String,
    pub triggers: Vec<String>,
    pub tools: Vec<ToolInfo>,
    /// Every action runs without asking.
    pub auto_all: bool,
    pub log: Vec<String>,
}

/// Which tools run without asking. Kept apart from the config so changing it
/// takes effect at once without restarting the plugin.
#[derive(Default)]
struct AutoApprove {
    all: bool,
    tools: Vec<String>,
}

struct Plugin {
    name: String,
    config: ServerConfig,
    auto: Mutex<AutoApprove>,
    /// "disabled", "sleeping" (not running; its tools are known from the cache
    /// and it starts on first use), "starting", "running" or "error".
    status: Mutex<(String, Option<String>)>,
    tools: Mutex<Vec<McpTool>>,
    conn: Mutex<Option<Arc<Connection>>>,
    last_used: Mutex<Instant>,
    /// Calls in flight; a busy plugin is never put to sleep.
    busy: AtomicUsize,
    /// One start at a time, however many calls arrive at once.
    starting: tokio::sync::Mutex<()>,
}

impl Plugin {
    fn auto_approves(&self, tool: &str) -> bool {
        let a = self.auto.lock().unwrap();
        a.all || a.tools.iter().any(|t| t == tool)
    }

    /// Puts a running plugin to sleep: stops its process, keeps its tools.
    fn sleep(&self) {
        // Take the connection first so the exit isn't reported as a crash.
        let conn = self.conn.lock().unwrap().take();
        if let Some(c) = conn {
            c.stop();
        }
        self.set_status("sleeping", None);
    }

    fn set_status(&self, status: &str, detail: Option<String>) {
        *self.status.lock().unwrap() = (status.to_string(), detail);
    }

    fn triggers(&self) -> Vec<String> {
        if self.config.triggers.is_empty() {
            vec![self.name.to_lowercase()]
        } else {
            self.config.triggers.iter().map(|t| t.to_lowercase()).collect()
        }
    }

    fn info(&self) -> PluginInfo {
        let (status, detail) = self.status.lock().unwrap().clone();
        let command = match (&self.config.command, &self.config.url) {
            (Some(c), _) => {
                std::iter::once(c.clone()).chain(self.config.args.iter().cloned()).collect::<Vec<_>>().join(" ")
            }
            (None, Some(u)) => u.clone(),
            _ => String::new(),
        };
        PluginInfo {
            name: self.name.clone(),
            status,
            detail,
            command,
            triggers: self.triggers(),
            tools: self
                .tools
                .lock()
                .unwrap()
                .iter()
                .map(|t| ToolInfo {
                    name: t.name.clone(),
                    description: t.description.clone(),
                    read_only: t.read_only,
                    auto_approve: self.auto_approves(&t.name),
                })
                .collect(),
            auto_all: self.auto.lock().unwrap().all,
            log: self.conn.lock().unwrap().as_ref().map(|c| c.stderr_lines()).unwrap_or_default(),
        }
    }
}

#[derive(Default)]
pub struct Host {
    plugins: Mutex<BTreeMap<String, Arc<Plugin>>>,
}

fn changed(app: &AppHandle) {
    let _ = app.emit("plugins://changed", ());
}

/// (Re)starts every plugin from mcp.json. Safe to call repeatedly.
pub async fn reload(app: &AppHandle) -> anyhow::Result<()> {
    let host = &app.state::<AppState>().plugins;
    let old: Vec<Arc<Plugin>> = host.plugins.lock().unwrap().values().cloned().collect();
    for p in old {
        if let Some(c) = p.conn.lock().unwrap().take() {
            c.stop();
        }
    }
    host.plugins.lock().unwrap().clear();

    if let Err(e) = write_desktop_script() {
        eprintln!("couldn't update the desktop plugin script: {e}");
    }
    let cfg = read_config()?;
    for (name, v) in servers(&cfg) {
        let config = parse_server(&v);
        let cached = cached_tools(&name, &config);
        let plugin = Arc::new(Plugin {
            auto: Mutex::new(AutoApprove::default()),
            name: name.clone(),
            status: Mutex::new((if cached.is_some() { "sleeping" } else { "starting" }.into(), None)),
            tools: Mutex::new(cached.clone().unwrap_or_default()),
            conn: Mutex::new(None),
            last_used: Mutex::new(Instant::now()),
            busy: AtomicUsize::new(0),
            starting: tokio::sync::Mutex::new(()),
            config,
        });
        *plugin.auto.lock().unwrap() =
            AutoApprove { all: plugin.config.auto_approve_all, tools: plugin.config.auto_approve.clone() };
        host.plugins.lock().unwrap().insert(name, plugin.clone());
        if plugin.config.disabled {
            plugin.set_status("disabled", None);
            continue;
        }
        // Known tools: stay asleep until the model calls one. New plugin: start it
        // once to learn its tools; the idle check puts it to sleep afterwards.
        if cached.is_none() {
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                if let Err(e) = start(&app, &plugin).await {
                    plugin.set_status("error", Some(e.to_string()));
                }
                changed(&app);
            });
        }
    }
    changed(app);
    Ok(())
}

async fn start(app: &AppHandle, plugin: &Arc<Plugin>) -> anyhow::Result<()> {
    let Some(command) = plugin.config.command.clone() else {
        if plugin.config.url.is_some() {
            anyhow::bail!("remote (HTTP) MCP servers aren't supported yet - use a local command");
        }
        anyhow::bail!("no `command` set");
    };
    let weak = Arc::downgrade(plugin);
    let app2 = app.clone();
    let conn = Connection::start(&command, &plugin.config.args, &plugin.config.env, INIT_TIMEOUT, move |event| {
        let Some(p) = weak.upgrade() else { return };
        let app = app2.clone();
        match event {
            Event::ToolsChanged => {
                tauri::async_runtime::spawn(async move {
                    let conn = p.conn.lock().unwrap().clone();
                    if let Some(c) = conn {
                        if let Ok(tools) = c.list_tools().await {
                            *p.tools.lock().unwrap() = tools;
                            changed(&app);
                        }
                    }
                });
            }
            Event::Exited => {
                // A reload stops the connection first, so only unexpected exits land here.
                if p.conn.lock().unwrap().is_some() {
                    let hint = p.conn.lock().unwrap().as_ref().map(|c| c.stderr_hint()).unwrap_or_default();
                    p.set_status("error", Some(format!("plugin exited{hint}")));
                    changed(&app);
                }
            }
        }
    })
    .await?;
    *plugin.conn.lock().unwrap() = Some(conn.clone());
    let tools = conn.list_tools().await?;
    save_tool_cache(&plugin.name, &plugin.config, &tools);
    *plugin.tools.lock().unwrap() = tools;
    *plugin.last_used.lock().unwrap() = Instant::now();
    plugin.set_status("running", None);
    Ok(())
}

/// Starts a sleeping plugin (or one that crashed) before a call.
async fn wake(app: &AppHandle, plugin: &Arc<Plugin>) -> anyhow::Result<()> {
    let _one_at_a_time = plugin.starting.lock().await;
    if plugin.conn.lock().unwrap().is_some() {
        return Ok(());
    }
    plugin.set_status("starting", None);
    changed(app);
    let result = start(app, plugin).await;
    if let Err(e) = &result {
        plugin.set_status("error", Some(e.to_string()));
    }
    changed(app);
    result
}

/// Every minute, stops plugins nobody has used for a while.
pub fn spawn_idle_check(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(60)).await;
            let plugins: Vec<Arc<Plugin>> = app.state::<AppState>().plugins.plugins.lock().unwrap().values().cloned().collect();
            let mut any = false;
            for p in plugins {
                let idle = p.last_used.lock().unwrap().elapsed() >= IDLE_STOP;
                if idle && p.busy.load(Ordering::SeqCst) == 0 && p.conn.lock().unwrap().is_some() {
                    p.sleep();
                    any = true;
                }
            }
            if any {
                changed(&app);
            }
        }
    });
}

// ---- tool cache: lets a sleeping plugin offer its tools without running ----

fn tool_cache_path() -> PathBuf {
    persona::config_dir().join("plugin-tools.json")
}

/// The cache is only trusted for the same command line it was made with.
fn cache_key(config: &ServerConfig) -> String {
    format!("{} {}", config.command.as_deref().unwrap_or_default(), config.args.join(" "))
}

fn cached_tools(name: &str, config: &ServerConfig) -> Option<Vec<McpTool>> {
    let text = std::fs::read_to_string(tool_cache_path()).ok()?;
    let all: Value = serde_json::from_str(&text).ok()?;
    let entry = all.get(name)?;
    if entry["key"].as_str()? != cache_key(config) {
        return None;
    }
    let tools: Vec<McpTool> = serde_json::from_value(entry["tools"].clone()).ok()?;
    (!tools.is_empty()).then_some(tools)
}

fn save_tool_cache(name: &str, config: &ServerConfig, tools: &[McpTool]) {
    let path = tool_cache_path();
    let mut all: Value = std::fs::read_to_string(&path).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(json!({}));
    all[name] = json!({ "key": cache_key(config), "tools": tools });
    if let Ok(text) = serde_json::to_string(&all) {
        let _ = std::fs::write(path, text);
    }
}

impl Host {
    pub fn info(&self) -> Vec<PluginInfo> {
        self.plugins.lock().unwrap().values().map(|p| p.info()).collect()
    }

    /// Finds the plugin and tool behind an exposed name like `github__create_issue`.
    fn resolve(&self, exposed: &str) -> Option<(Arc<Plugin>, McpTool)> {
        let plugins = self.plugins.lock().unwrap();
        for p in plugins.values() {
            if let Some(t) = p.tools.lock().unwrap().iter().find(|t| exposed_name(&p.name, &t.name) == exposed) {
                return Some((p.clone(), t.clone()));
            }
        }
        None
    }

    /// The plugin and tool behind an exposed name, and a short label for it
    /// ("browser › click"), for "Always allow".
    pub fn tool_names(&self, exposed: &str) -> Option<(String, String, String)> {
        let (p, t) = self.resolve(exposed)?;
        let action = t.name.strip_prefix(&format!("{}_", p.name)).unwrap_or(&t.name).replace('_', " ");
        Some((p.name.clone(), t.name.clone(), format!("{} › {action}", p.name)))
    }

    pub fn is_plugin_tool(&self, exposed: &str) -> bool {
        exposed.contains(SEP) && self.resolve(exposed).is_some()
    }

    /// Plugin tools to offer this turn. `context` is the recent user text; a
    /// plugin loads when it mentions one of its trigger words.
    pub fn schemas_for(&self, context: &str) -> Vec<Value> {
        let plugins = self.plugins.lock().unwrap();
        let running: Vec<&Arc<Plugin>> = plugins
            .values()
            .filter(|p| matches!(p.status.lock().unwrap().0.as_str(), "running" | "sleeping" | "starting"))
            .filter(|p| !p.tools.lock().unwrap().is_empty())
            .collect();
        let total: usize = running.iter().map(|p| p.tools.lock().unwrap().len()).sum();
        let words: Vec<String> = context
            .to_lowercase()
            .split(|c: char| !c.is_alphanumeric() && c != '-')
            .filter(|w| !w.is_empty())
            .map(String::from)
            .collect();
        let mut out = vec![];
        for p in running {
            let wanted = total <= ALWAYS_LOAD_LIMIT
                || context == "*"
                || p.triggers().iter().any(|t| t == "*" || words.iter().any(|w| w == t));
            if !wanted {
                continue;
            }
            for t in p.tools.lock().unwrap().iter() {
                let mut params = t.input_schema.clone();
                if params.get("type").is_none() {
                    params["type"] = json!("object");
                }
                if let Some(obj) = params.as_object_mut() {
                    obj.remove("$schema");
                }
                out.push(json!({
                    "type": "function",
                    "function": {
                        "name": exposed_name(&p.name, &t.name),
                        "description": format!("[{} plugin] {}", p.name, t.description),
                        "parameters": params
                    }
                }));
            }
        }
        out
    }

    /// Every available plugin's tools (for cloud models, which cope with many).
    pub fn all_schemas(&self) -> Vec<Value> {
        self.schemas_for("*")
    }

    /// One line per plugin for the system prompt.
    pub fn summary(&self) -> String {
        self.plugins
            .lock()
            .unwrap()
            .values()
            .map(|p| {
                let (status, _) = p.status.lock().unwrap().clone();
                let tools = p.tools.lock().unwrap().len();
                format!(
                    "- {} ({status}, {tools} tools; loads for the local model when the user says: {})",
                    p.name,
                    p.triggers().join(", ")
                )
            })
            .collect::<Vec<_>>()
            .join("\n")
    }

    /// `None` if no approval is needed; otherwise what the approval card should say.
    pub fn approval_text(&self, exposed: &str, args: &Value) -> Option<String> {
        let (p, t) = self.resolve(exposed)?;
        if t.read_only || p.auto_approves(&t.name) {
            return None;
        }
        if let Some(action) = describe_action(&t.name, args) {
            return Some(format!("{} › {action}", p.name));
        }
        let mut shown = serde_json::to_string(args).unwrap_or_default();
        if shown.chars().count() > 400 {
            shown = shown.chars().take(400).collect::<String>() + "…";
        }
        Some(format!("Run {} › {} with {shown}", p.name, t.name))
    }

    /// The tool's text output, plus any images it returned.
    pub async fn call(&self, app: &AppHandle, exposed: &str, args: &Value, max_chars: usize) -> (String, Vec<Image>) {
        let Some((p, t)) = self.resolve(exposed) else {
            return (format!("error: unknown plugin tool '{exposed}'"), vec![]);
        };
        p.busy.fetch_add(1, Ordering::SeqCst);
        *p.last_used.lock().unwrap() = Instant::now();
        let out = self.call_awake(app, &p, &t, args, max_chars).await;
        *p.last_used.lock().unwrap() = Instant::now();
        p.busy.fetch_sub(1, Ordering::SeqCst);
        out
    }

    async fn call_awake(&self, app: &AppHandle, p: &Arc<Plugin>, t: &McpTool, args: &Value, max_chars: usize) -> (String, Vec<Image>) {
        if p.conn.lock().unwrap().is_none() {
            let _ = app.emit("chat://tool", format!("Waking the {} plugin", p.name));
            if let Err(e) = wake(app, p).await {
                return (format!("error: plugin '{}' couldn't start: {e}", p.name), vec![]);
            }
        }
        let conn = p.conn.lock().unwrap().clone();
        let Some(conn) = conn else {
            return (format!("error: plugin '{}' isn't running", p.name), vec![]);
        };
        let result = conn.call_tool_raw(&t.name, args, CALL_TIMEOUT).await;
        let images = result.as_ref().map(mcp::content_images).unwrap_or_default();
        let text = match result.map(|r| (mcp::content_to_text(&r), r["isError"].as_bool().unwrap_or(false))) {
            Ok((text, is_error)) => {
                let mut text = if is_error { format!("error: {text}") } else { text };
                if text.chars().count() > max_chars {
                    text = text.chars().take(max_chars).collect::<String>() + "\n…(truncated)";
                }
                if text.trim().is_empty() && images.is_empty() {
                    "(no output)".into()
                } else {
                    text
                }
            }
            Err(e) => format!("error: {e}"),
        };
        (text, images)
    }
}

/// Plain-language approval text for common browser/desktop actions, which
/// describe their target in an `element` argument. `None` falls back to raw JSON.
fn describe_action(tool: &str, args: &Value) -> Option<String> {
    let s = |k: &str| args[k].as_str().map(str::trim).filter(|v| !v.is_empty());
    let short =
        |v: &str| if v.chars().count() > 300 { v.chars().take(300).collect::<String>() + "…" } else { v.to_string() };
    let action = tool.strip_prefix("browser_").unwrap_or(tool);
    Some(match action {
        "navigate" => format!("open {}", s("url")?),
        "click" => format!("click “{}”", s("element")?),
        "hover" => format!("hover over “{}”", s("element")?),
        "type" | "set_text" => {
            format!("type “{}” into “{}”", short(s("text")?), s("element").unwrap_or("the focused field"))
        }
        "press_key" | "press_keys" => format!("press {}", s("key").or(s("keys"))?),
        "select_option" => format!("choose {} in “{}”", args["values"], s("element")?),
        "fill_form" => format!("fill in a form: {}", short(&args["fields"].to_string())),
        _ => return None,
    })
}

// ---- config edits from the UI ----

fn edit_server(name: &str, f: impl FnOnce(&mut Map<String, Value>)) -> anyhow::Result<()> {
    let mut cfg = read_config()?;
    let entry = cfg["mcpServers"]
        .as_object_mut()
        .and_then(|m| m.get_mut(name))
        .and_then(Value::as_object_mut)
        .ok_or_else(|| anyhow::anyhow!("no plugin named '{name}'"))?;
    f(entry);
    write_config(&cfg)
}

pub fn set_enabled(name: &str, enabled: bool) -> anyhow::Result<()> {
    edit_server(name, |e| {
        if enabled {
            e.remove("disabled");
        } else {
            e.insert("disabled".into(), json!(true));
        }
    })
}

impl Host {
    /// Lets one tool run without asking (or not). Saved to mcp.json and applied at
    /// once, without restarting the plugin. Turning one tool off while "Auto" is on
    /// switches to a custom list of everything else.
    pub fn set_auto_approve(&self, name: &str, tool: &str, auto: bool) -> anyhow::Result<()> {
        let plugin = self
            .plugins
            .lock()
            .unwrap()
            .get(name)
            .cloned()
            .ok_or_else(|| anyhow::anyhow!("no plugin named '{name}'"))?;
        let known: Vec<String> =
            plugin.tools.lock().unwrap().iter().filter(|t| !t.read_only).map(|t| t.name.clone()).collect();
        let next = {
            let a = plugin.auto.lock().unwrap();
            let mut list = if a.all { known } else { a.tools.clone() };
            list.retain(|t| t != tool);
            if auto {
                list.push(tool.to_string());
            }
            AutoApprove { all: false, tools: list }
        };
        save_auto_approve(name, &next)?;
        *plugin.auto.lock().unwrap() = next;
        Ok(())
    }

    /// "Auto" (every action runs without asking) or "Ask first" (every action asks).
    pub fn set_auto_approve_all(&self, name: &str, all: bool) -> anyhow::Result<()> {
        let plugin = self
            .plugins
            .lock()
            .unwrap()
            .get(name)
            .cloned()
            .ok_or_else(|| anyhow::anyhow!("no plugin named '{name}'"))?;
        let next = AutoApprove { all, tools: vec![] };
        save_auto_approve(name, &next)?;
        *plugin.auto.lock().unwrap() = next;
        Ok(())
    }
}

fn save_auto_approve(name: &str, a: &AutoApprove) -> anyhow::Result<()> {
    edit_server(name, |e| {
        e.insert("autoApprove".into(), json!(a.tools));
        if a.all {
            e.insert("autoApproveAll".into(), json!(true));
        } else {
            e.remove("autoApproveAll");
        }
    })
}

/// Adds a plugin from a command line such as `npx -y @modelcontextprotocol/server-filesystem ~/Documents`.
pub fn add(name: &str, command_line: &str, triggers: &str) -> anyhow::Result<()> {
    let name = name.trim();
    if name.is_empty() || !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        anyhow::bail!("use a short name with letters, numbers, - or _");
    }
    let mut parts = shell_words::split(command_line.trim())?;
    if parts.is_empty() {
        anyhow::bail!("enter the command that starts the plugin");
    }
    // Expand ~ since there's no shell in between.
    let home = dirs::home_dir().map(|h| h.to_string_lossy().to_string()).unwrap_or_default();
    for p in parts.iter_mut() {
        if p == "~" || p.starts_with("~/") {
            *p = p.replacen('~', &home, 1);
        }
    }
    let command = parts.remove(0);
    let mut entry = json!({ "command": command, "args": parts });
    let triggers: Vec<String> = triggers
        .split(|c: char| c == ',' || c.is_whitespace())
        .filter(|t| !t.is_empty())
        .map(|t| t.to_lowercase())
        .collect();
    if !triggers.is_empty() {
        entry["triggers"] = json!(triggers);
    }
    let mut cfg = read_config()?;
    let servers =
        cfg["mcpServers"].as_object_mut().ok_or_else(|| anyhow::anyhow!("mcp.json has no mcpServers object"))?;
    if servers.contains_key(name) {
        anyhow::bail!("a plugin named '{name}' already exists");
    }
    servers.insert(name.to_string(), entry);
    write_config(&cfg)
}

/// The Playwright MCP build Fanta uses for the browser plugin.
const PLAYWRIGHT_MCP: &str = "@playwright/mcp@0.0.83";
const BROWSER_TOKEN_ENV: &str = "PLAYWRIGHT_MCP_EXTENSION_TOKEN";
const BROWSER_TRIGGERS: [&str; 10] =
    ["web", "browser", "site", "website", "page", "open", "search", "google", "url", "link"];

/// How the browser plugin reaches a browser: the user's own Chrome (through the
/// Playwright Extension, so their profile, logins and tabs are used) or a separate one.
#[derive(Debug, Serialize, PartialEq)]
pub struct BrowserMode {
    pub installed: bool,
    pub uses_my_chrome: bool,
    pub has_token: bool,
}

pub fn browser_mode() -> anyhow::Result<BrowserMode> {
    let cfg = read_config()?;
    let Some(entry) = servers(&cfg).remove("browser") else {
        return Ok(BrowserMode { installed: false, uses_my_chrome: false, has_token: false });
    };
    let c = parse_server(&entry);
    Ok(BrowserMode {
        installed: true,
        uses_my_chrome: c.args.iter().any(|a| a == "--extension"),
        has_token: c.env.get(BROWSER_TOKEN_ENV).is_some_and(|t| !t.trim().is_empty()),
    })
}

/// Points the browser plugin at the user's running Chrome (adding the plugin if needed).
/// `token` from the extension skips the per-connection approval; None keeps any saved one.
pub fn use_my_chrome(token: Option<&str>) -> anyhow::Result<()> {
    let mut cfg = read_config()?;
    let servers =
        cfg["mcpServers"].as_object_mut().ok_or_else(|| anyhow::anyhow!("mcp.json has no mcpServers object"))?;
    let entry = servers.entry("browser").or_insert_with(|| json!({ "triggers": BROWSER_TRIGGERS }));
    let e = entry.as_object_mut().ok_or_else(|| anyhow::anyhow!("the browser plugin entry isn't an object"))?;
    e.insert("command".into(), json!("npx"));
    e.insert("args".into(), json!(["-y", PLAYWRIGHT_MCP, "--extension"]));
    e.remove("url");
    if let Some(t) = token.map(str::trim) {
        let env = e.entry("env").or_insert_with(|| json!({}));
        if let Some(env) = env.as_object_mut() {
            if t.is_empty() {
                env.remove(BROWSER_TOKEN_ENV);
            } else {
                env.insert(BROWSER_TOKEN_ENV.into(), json!(t));
            }
        }
    }
    write_config(&cfg)
}

/// Back to a separate Chromium window with its own profile kept in Fanta's config folder.
pub fn use_separate_browser() -> anyhow::Result<()> {
    let dir = persona::config_dir().join("browser").to_string_lossy().to_string();
    edit_server("browser", |e| {
        e.insert("args".into(), json!(["-y", PLAYWRIGHT_MCP, "--user-data-dir", dir]));
    })
}

pub fn remove(name: &str) -> anyhow::Result<()> {
    let mut cfg = read_config()?;
    if let Some(m) = cfg["mcpServers"].as_object_mut() {
        m.remove(name);
    }
    write_config(&cfg)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn describes_browser_actions() {
        assert_eq!(
            describe_action("browser_click", &json!({ "element": "Sign in button", "target": "e12" })).unwrap(),
            "click “Sign in button”"
        );
        assert_eq!(
            describe_action("browser_navigate", &json!({ "url": "https://example.com" })).unwrap(),
            "open https://example.com"
        );
        assert_eq!(
            describe_action("browser_type", &json!({ "text": "hi" })).unwrap(),
            "type “hi” into “the focused field”"
        );
        // Missing the describing argument: fall back to raw JSON.
        assert!(describe_action("browser_click", &json!({ "target": "e12" })).is_none());
        assert!(describe_action("create_issue", &json!({})).is_none());
    }

    #[test]
    fn exposed_names_are_valid() {
        assert_eq!(exposed_name("git hub", "create.issue"), "git_hub__create_issue");
        assert!(exposed_name(&"x".repeat(50), &"y".repeat(50)).len() <= 64);
    }

    #[test]
    fn parses_claude_desktop_entry() {
        let v = json!({
            "command": "npx", "args": ["-y", "pkg"], "env": { "TOKEN": "t" },
            "disabled": true, "autoApprove": ["read_file"], "someOtherClientKey": 1
        });
        let c = parse_server(&v);
        assert_eq!(c.command.as_deref(), Some("npx"));
        assert_eq!(c.args, vec!["-y", "pkg"]);
        assert_eq!(c.env.get("TOKEN").map(String::as_str), Some("t"));
        assert!(c.disabled);
        assert_eq!(c.auto_approve, vec!["read_file"]);
    }
}
