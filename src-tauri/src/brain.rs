//! Which model Fanta thinks with: the local Ollama model (default), or a cloud
//! model with the user's own API key. Keys live in the GNOME keyring.

use serde::Serialize;
use serde_json::Value;
use std::collections::BTreeMap;
use tauri::{AppHandle, Manager};

use crate::cloud;
use crate::llm::Message;
use crate::{db, AppState};

pub const PROVIDERS: [&str; 5] = ["local", "anthropic", "openai", "gemini", "custom"];
const KEYRING_SERVICE: &str = "fanta";

// settings keys
const PROVIDER: &str = "brain_provider";
const BACKGROUND: &str = "brain_background";
/// Base URL of the user's own OpenAI-compatible endpoint (LM Studio, vLLM, OpenRouter, a company proxy…).
const CUSTOM_URL: &str = "brain_custom_url";
fn model_key(provider: &str) -> String {
    format!("brain_model_{provider}")
}

fn default_model(provider: &str) -> Option<&'static str> {
    match provider {
        "anthropic" => Some("claude-opus-5-5"),
        _ => None, // OpenAI/Gemini: picked from the user's own model list
    }
}

#[derive(Serialize)]
pub struct Status {
    /// "local", "anthropic", "openai", "gemini" or "custom"
    pub provider: String,
    pub model: String,
    /// Use the cloud model for briefs, nudges and focus digests too.
    pub background: bool,
    /// Which providers have a key saved, and the chosen model for each.
    pub keys: BTreeMap<String, bool>,
    pub models: BTreeMap<String, String>,
    pub local_model: String,
    /// The custom endpoint's base URL, empty until one is set.
    pub custom_url: String,
}

fn keyring(provider: &str) -> anyhow::Result<keyring::Entry> {
    Ok(keyring::Entry::new(KEYRING_SERVICE, &format!("{provider}-api-key"))?)
}

fn key_for(provider: &str) -> anyhow::Result<String> {
    keyring(provider)?
        .get_password()
        .map_err(|_| anyhow::anyhow!("no API key saved for {provider} - add one in Settings → Brain"))
}

/// The custom endpoint's key is optional; the others need one.
fn key_or_empty(provider: &str) -> anyhow::Result<String> {
    match provider {
        "custom" => Ok(keyring(provider).ok().and_then(|k| k.get_password().ok()).unwrap_or_default()),
        _ => key_for(provider),
    }
}

fn custom_url(app: &AppHandle) -> anyhow::Result<String> {
    setting(app, CUSTOM_URL)
        .filter(|u| !u.is_empty())
        .ok_or_else(|| anyhow::anyhow!("add your endpoint's URL in Settings → Model"))
}

/// Base URL for an OpenAI-compatible provider.
fn base_url(app: &AppHandle, provider: &str) -> anyhow::Result<String> {
    match provider {
        "openai" => Ok(cloud::OPENAI_URL.into()),
        "gemini" => Ok(cloud::GEMINI_URL.into()),
        "custom" => custom_url(app),
        _ => anyhow::bail!("{provider} isn't an OpenAI-compatible provider"),
    }
}

/// Checks and tidies a custom endpoint URL. Plain http is only allowed on this
/// machine or the local network, since the API key would travel unencrypted.
pub fn normalize_url(raw: &str) -> anyhow::Result<String> {
    let raw = raw.trim().trim_end_matches('/');
    // People often paste the full chat URL; keep only the base.
    let raw = raw.strip_suffix("/chat/completions").or_else(|| raw.strip_suffix("/models")).unwrap_or(raw);
    let url = reqwest::Url::parse(raw)
        .map_err(|_| anyhow::anyhow!("that doesn't look like a URL - e.g. http://localhost:1234/v1"))?;
    let host = url.host_str().unwrap_or_default();
    match url.scheme() {
        "https" => {}
        "http" if is_local(host) => {}
        "http" => {
            anyhow::bail!("use https for {host} - plain http is only allowed for localhost and your local network")
        }
        s => anyhow::bail!("{s}:// isn't supported - use http or https"),
    }
    if host.is_empty() {
        anyhow::bail!("the URL needs a host, e.g. http://localhost:1234/v1");
    }
    Ok(url.as_str().trim_end_matches('/').to_string())
}

fn is_local(host: &str) -> bool {
    let host = host.trim_start_matches('[').trim_end_matches(']');
    if host == "localhost" || host.ends_with(".local") || host.ends_with(".localhost") {
        return true;
    }
    match host.parse::<std::net::IpAddr>() {
        Ok(std::net::IpAddr::V4(ip)) => ip.is_loopback() || ip.is_private() || ip.is_link_local(),
        Ok(std::net::IpAddr::V6(ip)) => ip.is_loopback() || (ip.segments()[0] & 0xfe00) == 0xfc00,
        Err(_) => false,
    }
}

pub fn set_custom_url(app: &AppHandle, url: &str) -> anyhow::Result<String> {
    let url = normalize_url(url)?;
    db::set_setting(&app.state::<AppState>().db.lock().unwrap(), CUSTOM_URL, &url)?;
    Ok(url)
}

fn setting(app: &AppHandle, key: &str) -> Option<String> {
    db::get_setting(&app.state::<AppState>().db.lock().unwrap(), key).ok().flatten()
}

fn model_for(app: &AppHandle, provider: &str) -> Option<String> {
    if provider == "local" {
        return Some(app.state::<AppState>().persona.model.clone());
    }
    setting(app, &model_key(provider)).or_else(|| default_model(provider).map(String::from))
}

pub fn provider(app: &AppHandle) -> String {
    setting(app, PROVIDER).filter(|p| PROVIDERS.contains(&p.as_str())).unwrap_or_else(|| "local".into())
}

pub fn is_cloud(app: &AppHandle) -> bool {
    provider(app) != "local"
}

pub fn status(app: &AppHandle) -> Status {
    let provider = provider(app);
    let mut keys = BTreeMap::new();
    let mut models = BTreeMap::new();
    for p in &PROVIDERS[1..] {
        keys.insert(p.to_string(), keyring(p).map(|k| k.get_password().is_ok()).unwrap_or(false));
        models.insert(p.to_string(), model_for(app, p).unwrap_or_default());
    }
    Status {
        model: model_for(app, &provider).unwrap_or_default(),
        background: setting(app, BACKGROUND).as_deref() == Some("1"),
        local_model: app.state::<AppState>().persona.model.clone(),
        custom_url: setting(app, CUSTOM_URL).unwrap_or_default(),
        provider,
        keys,
        models,
    }
}

pub fn save_key(provider: &str, key: &str) -> anyhow::Result<()> {
    if !PROVIDERS[1..].contains(&provider) {
        anyhow::bail!("unknown provider {provider}");
    }
    let key = key.trim();
    if key.is_empty() {
        let _ = keyring(provider)?.delete_credential();
    } else {
        keyring(provider)?.set_password(key)?;
    }
    Ok(())
}

pub fn configure(app: &AppHandle, provider: &str, model: Option<&str>, background: bool) -> anyhow::Result<()> {
    if !PROVIDERS.contains(&provider) {
        anyhow::bail!("unknown provider {provider}");
    }
    match provider {
        "local" => {}
        "custom" => {
            custom_url(app)?;
            if model.map(str::trim).unwrap_or_default().is_empty() && model_for(app, provider).is_none() {
                anyhow::bail!("enter the model name your endpoint serves");
            }
        }
        _ => {
            key_for(provider)?;
        }
    }
    let state = app.state::<AppState>();
    let conn = state.db.lock().unwrap();
    db::set_setting(&conn, PROVIDER, provider)?;
    db::set_setting(&conn, BACKGROUND, if background { "1" } else { "0" })?;
    if let Some(m) = model.map(str::trim).filter(|m| !m.is_empty()) {
        if provider != "local" {
            db::set_setting(&conn, &model_key(provider), m)?;
        }
    }
    Ok(())
}

pub async fn list_models(app: &AppHandle, provider: &str, key: Option<&str>) -> anyhow::Result<Vec<String>> {
    let key = match key.map(str::trim).filter(|k| !k.is_empty()) {
        Some(k) => k.to_string(),
        None => key_or_empty(provider)?,
    };
    let http = app.state::<AppState>().http.clone();
    match provider {
        "anthropic" => cloud::anthropic_models(&http, &key).await,
        "openai" | "gemini" | "custom" => {
            cloud::openai_models(&http, &base_url(app, provider)?, &key).await.map_err(|e| {
                if provider == "custom" {
                    anyhow::anyhow!("couldn't list models at {}: {e}", base_url(app, provider).unwrap_or_default())
                } else {
                    e
                }
            })
        }
        _ => anyhow::bail!("{provider} has no model list"),
    }
}

async fn chat_with(
    app: &AppHandle,
    provider: &str,
    messages: &[Message],
    tools: &[Value],
    on_token: impl FnMut(&str),
) -> anyhow::Result<Message> {
    let state = app.state::<AppState>();
    let model =
        model_for(app, provider).ok_or_else(|| anyhow::anyhow!("pick a {provider} model in Settings → Brain"))?;
    match provider {
        "anthropic" => cloud::anthropic_chat(&state.http, &key_for(provider)?, &model, messages, tools, on_token).await,
        "openai" | "gemini" | "custom" => {
            let base = base_url(app, provider)?;
            cloud::openai_chat(&state.http, &base, &key_or_empty(provider)?, &model, messages, tools, on_token).await
        }
        _ => state.ollama.chat(&model, messages, tools, on_token).await,
    }
}

/// A chat turn with the user's chosen model.
pub async fn chat(
    app: &AppHandle,
    messages: &[Message],
    tools: &[Value],
    on_token: impl FnMut(&str),
) -> anyhow::Result<Message> {
    chat_with(app, &provider(app), messages, tools, on_token).await
}

/// Background writing (briefs, nudges, digests): local unless the user opted in.
pub async fn background(app: &AppHandle, messages: &[Message]) -> anyhow::Result<String> {
    let s = status(app);
    let provider = if s.background { s.provider } else { "local".into() };
    Ok(chat_with(app, &provider, messages, &[], |_| {}).await?.content.trim().to_string())
}

#[cfg(test)]
mod tests {
    use super::normalize_url;
    use crate::cloud;
    use crate::llm::Message;

    /// Against a running OpenAI-compatible server without a key:
    /// `FANTA_TEST_ENDPOINT=http://127.0.0.1:8765/v1 cargo test -- --ignored custom_endpoint --nocapture`
    #[tokio::test]
    #[ignore]
    async fn custom_endpoint_without_key() {
        let base = normalize_url(&std::env::var("FANTA_TEST_ENDPOINT").unwrap()).unwrap();
        let http = reqwest::Client::new();
        let models = cloud::openai_models(&http, &base, "").await.unwrap();
        assert_eq!(models, ["my-local-model"], "embedding models are filtered out");
        let mut streamed = String::new();
        let reply = cloud::openai_chat(&http, &base, "", "my-local-model", &[Message::new("user", "hi")], &[], |t| {
            streamed.push_str(t)
        })
        .await
        .unwrap();
        assert_eq!(reply.content, "Hello from my-local-model");
        assert_eq!(streamed, reply.content);
    }

    #[test]
    fn custom_urls_are_tidied_and_checked() {
        assert_eq!(normalize_url(" http://localhost:1234/v1/ ").unwrap(), "http://localhost:1234/v1");
        assert_eq!(
            normalize_url("http://192.168.1.20:8000/v1/chat/completions").unwrap(),
            "http://192.168.1.20:8000/v1"
        );
        assert_eq!(normalize_url("https://openrouter.ai/api/v1/models").unwrap(), "https://openrouter.ai/api/v1");
        assert_eq!(normalize_url("http://[::1]:11434/v1").unwrap(), "http://[::1]:11434/v1");
        assert!(normalize_url("http://api.example.com/v1").is_err(), "a public host must use https");
        assert!(normalize_url("ftp://localhost/v1").is_err());
        assert!(normalize_url("localhost:1234").is_err());
    }
}
