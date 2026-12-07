import { ReactNode, useEffect, useState } from "react";
import { api, BrainStatus, Provider } from "../api";
import { CpuIcon, ExternalIcon, LockIcon, MonitorIcon, PlugIcon } from "../ui/Icons";
import { Sparkle } from "../ui/kawaii";
import { Combo } from "../ui/Select";

const PROVIDERS: { id: Provider; name: string; badge: ReactNode; blurb: string; keyHint: string; keyUrl: string }[] = [
  { id: "local", name: "On this computer", badge: <MonitorIcon size={16} />, blurb: "Private and free", keyHint: "", keyUrl: "" },
  { id: "anthropic", name: "Claude", badge: "C", blurb: "Anthropic", keyHint: "sk-ant-…", keyUrl: "https://console.anthropic.com/settings/keys" },
  { id: "openai", name: "OpenAI", badge: "O", blurb: "GPT models", keyHint: "sk-…", keyUrl: "https://platform.openai.com/api-keys" },
  { id: "gemini", name: "Gemini", badge: "G", blurb: "Google AI Studio", keyHint: "AIza…", keyUrl: "https://aistudio.google.com/apikey" },
  { id: "custom", name: "Custom endpoint", badge: <PlugIcon size={16} />, blurb: "Any OpenAI-compatible URL", keyHint: "Only if needed - saved when you press Connect", keyUrl: "" },
];

// Common OpenAI-compatible servers, to fill the URL in one click.
const ENDPOINTS = [
  { label: "LM Studio", url: "http://localhost:1234/v1" },
  { label: "Ollama", url: "http://localhost:11434/v1" },
  { label: "vLLM", url: "http://localhost:8000/v1" },
  { label: "OpenRouter", url: "https://openrouter.ai/api/v1" },
];

const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

export default function Brain() {
  const [status, setStatus] = useState<BrainStatus | null>(null);
  const [selected, setSelected] = useState<Provider>("local");
  const [key, setKey] = useState("");
  const [url, setUrl] = useState("");
  const [model, setModel] = useState("");
  const [models, setModels] = useState<string[]>([]);
  const [background, setBackground] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  async function refresh(pick?: Provider) {
    const s = await api.brainStatus();
    setStatus(s);
    setBackground(s.background);
    setUrl((u) => u || s.custom_url);
    const p = pick ?? s.provider;
    setSelected(p);
    setModel(p === "local" ? s.local_model : s.models[p] ?? "");
  }
  useEffect(() => {
    refresh();
  }, []);

  function choose(p: Provider) {
    setSelected(p);
    setKey("");
    setModels([]);
    setMessage(null);
    setModel(p === "local" ? status?.local_model ?? "" : status?.models[p] ?? "");
  }

  async function run(action: () => Promise<string | void>) {
    setBusy(true);
    setMessage(null);
    try {
      const text = await action();
      if (text) setMessage({ ok: true, text });
    } catch (e) {
      setMessage({ ok: false, text: String(e) });
    } finally {
      setBusy(false);
    }
  }

  /** Saves the endpoint (and key, if typed), then tries to list its models. */
  function connectCustom() {
    return run(async () => {
      const saved = await api.brainSetCustomUrl(url);
      setUrl(saved);
      if (key.trim()) await api.brainSaveKey("custom", key);
      setKey("");
      await refresh("custom");
      try {
        const list = await api.brainModels("custom");
        setModels(list);
        if (!model && list.length) setModel(list[0]);
        return list.length ? `Connected to ${hostOf(saved)} - ${list.length} models available.` : `Saved. ${hostOf(saved)} didn't list any models - type the model name below.`;
      } catch (e) {
        // Some servers don't implement /models; the URL is still saved and a model can be typed.
        return `Saved, but listing models failed (${String(e).replace(/^Error: /, "")}). You can still type the model name below.`;
      }
    });
  }

  const info = PROVIDERS.find((p) => p.id === selected)!;
  const custom = selected === "custom";
  const hasKey = !!status?.keys[selected];
  const hasUrl = !!status?.custom_url;
  const active = status?.provider === selected;
  const ready = selected === "local" || (custom ? hasUrl && !!model.trim() : hasKey && !!model.trim());
  const destination = custom ? (hasUrl ? hostOf(status!.custom_url) : "your endpoint") : info.name;

  return (
    <section className="card brain">
      <div className="card-title">
        <CpuIcon size={18} />
        <span>Model</span>
      </div>
      <p className="muted small">Choose what Fanta thinks with: a model on this computer, a cloud provider with your own API key, or any OpenAI-compatible endpoint.</p>

      <div className="provider-grid">
        {PROVIDERS.map((p) => (
          <button key={p.id} className={`provider ${selected === p.id ? "selected" : ""}`} onClick={() => choose(p.id)}>
            <span className="provider-badge">{p.badge}</span>
            <span className="provider-text">
              <span className="provider-name">{p.name}</span>
              <span className="muted tiny">{status?.provider === p.id ? "In use" : p.blurb}</span>
            </span>
            {status?.provider === p.id && <Sparkle size={11} tone="pink" className="provider-on kw-twinkle-inline" />}
          </button>
        ))}
      </div>

      {selected === "local" ? (
        <p className="small">
          Using <code>{status?.local_model}</code> through Ollama. Nothing leaves this computer. Change the model in <code>persona.yaml</code>.
        </p>
      ) : (
        <>
          {custom && (
            <>
              <label>
                <span>
                  Endpoint URL {hasUrl && <span className="ok-text">· saved</span>}
                </span>
                <div className="inline">
                  <input
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && url.trim() && !busy && connectCustom()}
                    placeholder="http://localhost:1234/v1"
                    spellCheck={false}
                    aria-label="Endpoint URL"
                  />
                  <button className="btn ghost" disabled={busy || !url.trim()} onClick={connectCustom}>
                    Connect
                  </button>
                </div>
              </label>
              <div className="examples" aria-label="Common endpoints">
                {ENDPOINTS.map((x) => (
                  <button key={x.label} className={`chip-btn ${url === x.url ? "on" : ""}`} onClick={() => setUrl(x.url)} title={x.url}>
                    {x.label}
                  </button>
                ))}
              </div>
              <p className="muted tiny endpoint-hint">
                The base URL that ends before <code>/chat/completions</code>. Plain http only works for this computer and your local network.
              </p>
            </>
          )}

          <label>
            <span>
              API key {custom && !hasKey && <span className="muted">(optional)</span>}
              {hasKey && <span className="ok-text"> · saved in your keyring</span>}
            </span>
            <div className="inline">
              <input type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder={hasKey ? "•••••••• (leave empty to keep)" : info.keyHint} />
              {!custom && (
                <button
                  className="btn ghost"
                  disabled={busy || !key.trim()}
                  onClick={() =>
                    run(async () => {
                      const list = await api.brainModels(selected, key);
                      await api.brainSaveKey(selected, key);
                      setKey("");
                      setModels(list);
                      if (!model && list.length) setModel(list[0]);
                      await refresh(selected);
                      return `Key works - ${list.length} models available.`;
                    })
                  }
                >
                  Save
                </button>
              )}
            </div>
          </label>
          {info.keyUrl && (
            <button className="key-link" onClick={() => api.openLink(info.keyUrl)}>
              Get a {info.name} key <ExternalIcon size={12} />
            </button>
          )}

          <label>
            Model
            <div className="inline">
              <Combo value={model} suggestions={models} onChange={setModel} placeholder={custom ? "e.g. qwen2.5-7b-instruct" : "Fetch the list, or type a model id"} />
              <button
                className="btn ghost"
                disabled={busy || (custom ? !hasUrl : !hasKey)}
                onClick={() =>
                  run(async () => {
                    const list = await api.brainModels(selected);
                    setModels(list);
                    return `${list.length} models - pick one from the list.`;
                  })
                }
              >
                Fetch
              </button>
            </div>
          </label>
          {custom && <p className="muted tiny endpoint-hint">For tools and plugins to work, the model must support OpenAI-style function calling.</p>}
        </>
      )}

      <label className="check">
        <input type="checkbox" checked={background} disabled={selected === "local"} onChange={(e) => setBackground(e.target.checked)} />
        <span>Also use it for morning briefs, nudges and focus digests</span>
      </label>
      {selected !== "local" && (
        <p className="muted tiny privacy">
          <LockIcon size={13} /> When chatting, your messages, open tasks, today's meetings and recent message previews go to {destination}. Sorting your
          notifications always stays on this computer.
        </p>
      )}

      <div className="form-actions">
        <button
          className="btn primary"
          disabled={busy || !ready}
          title={custom && !hasUrl ? "Connect an endpoint first" : undefined}
          onClick={() =>
            run(async () => {
              await api.brainConfigure(selected, selected === "local" ? null : model, background && selected !== "local");
              await refresh(selected);
              return `Fanta is now thinking with ${custom ? hostOf(status?.custom_url ?? "") : info.name}${selected === "local" ? "" : ` (${model})`}.`;
            })
          }
        >
          {active ? "Save" : `Use ${custom ? "this endpoint" : info.name}`}
        </button>
        {hasKey && selected !== "local" && (
          <button
            className="btn ghost danger"
            disabled={busy}
            onClick={() =>
              run(async () => {
                // Without its key a hosted provider can't work, so fall back to the local model.
                if (status?.provider === selected && !custom) await api.brainConfigure("local", null, false);
                await api.brainSaveKey(selected, "");
                await refresh(selected);
                return "Key removed.";
              })
            }
          >
            Remove key
          </button>
        )}
      </div>
      {message && <p className={message.ok ? "ok-text" : "error-text"}>{message.text}</p>}
    </section>
  );
}
