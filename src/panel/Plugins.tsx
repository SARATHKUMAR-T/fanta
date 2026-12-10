import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { api, AppCli, BrowserMode, PluginInfo } from "../api";
import { CheckIcon, ChevronDownIcon, ExternalIcon, GlobeIcon, PlugIcon, RefreshIcon, TerminalIcon, TrashIcon } from "../ui/Icons";

const EXAMPLES = [
  { name: "files", command: "npx -y @modelcontextprotocol/server-filesystem ~/Documents", triggers: "files, file, folder, document" },
  { name: "github", command: "npx -y @modelcontextprotocol/server-github", triggers: "github, pr, issue, repo" },
];

// Ready-made plugins that give Fanta hands on the computer. One click adds them.
type Preset = { name: string; label: string; hint: string } & ({ command: string; triggers: string } | { install: () => Promise<void> });
const PRESETS: Preset[] = [
  {
    name: "browser",
    label: "Web browser",
    hint: "Opens sites, reads pages, clicks and fills forms in your own Chrome, signed in as you.",
    install: () => api.browserUseMyChrome(),
  },
  {
    name: "desktop",
    label: "Desktop apps",
    hint: "Reads and clicks the windows of any app through Linux accessibility, and takes screenshots.",
    install: () => api.pluginAddDesktop(),
  },
];

const EXTENSION_URL = "https://chromewebstore.google.com/detail/playwright-extension/mmlmfjhmonkocbjadbfplnigmagldckm";

/** Lets the browser tools use the user's own Chrome profile (logins, cookies, tabs) instead of a blank one. */
export function BrowserSetup({ run }: { run: (action: () => Promise<void>) => Promise<void> }) {
  const [mode, setMode] = useState<BrowserMode | null>(null);
  const [token, setToken] = useState("");
  const refresh = () => api.browserMode().then(setMode).catch(() => setMode(null));
  useEffect(() => {
    refresh();
    const un = listen("plugins://changed", refresh);
    return () => {
      un.then((f) => f());
    };
  }, []);
  if (!mode?.installed) return null;

  if (!mode.uses_my_chrome) {
    return (
      <div className="browser-setup">
        <GlobeIcon size={18} />
        <div className="browser-setup-body">
          <b>Browser opens without your logins</b>
          <p>Right now web tasks run in a separate, empty browser. Switch to your own Chrome to use your profile, saved logins and open tabs.</p>
          <div className="form-actions">
            <button className="btn primary small" onClick={() => run(() => api.browserUseMyChrome()).then(refresh)}>
              Use my Chrome
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="browser-setup on">
      <GlobeIcon size={18} />
      <div className="browser-setup-body">
        <b>Using your Chrome profile</b>
        <ol className="guide">
          <li>
            Install the <b>Playwright Extension</b> in Chrome.{" "}
            <button className="key-link" onClick={() => api.openLink(EXTENSION_URL)}>
              Open Chrome Web Store <ExternalIcon size={12} />
            </button>
          </li>
          <li>Keep Chrome open. The first time Fanta browses, Chrome asks which tab to share. Pick one and allow it.</li>
          <li>
            Optional: to skip that prompt, copy the token shown in the extension and paste it here.
            {mode.has_token && (
              <span className="ok-text">
                {" "}
                <CheckIcon size={12} /> Token saved
              </span>
            )}
          </li>
        </ol>
        <div className="inline">
          <input type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder={mode.has_token ? "•••••••• (saved)" : "Extension token"} aria-label="Extension token" />
          <button
            className="btn ghost"
            disabled={!token.trim()}
            onClick={() =>
              run(async () => {
                await api.browserUseMyChrome(token);
                setToken("");
              }).then(refresh)
            }
          >
            Save
          </button>
        </div>
        <div className="form-actions">
          {mode.has_token && (
            <button className="btn link small" onClick={() => run(() => api.browserUseMyChrome("")).then(refresh)}>
              Forget token
            </button>
          )}
          <button className="btn link small" onClick={() => run(api.browserUseSeparate).then(refresh)}>
            Use a separate browser instead
          </button>
        </div>
      </div>
    </div>
  );
}

/** "browser_navigate" → "Navigate", "set_text" → "Set text". */
function toolLabel(plugin: string, tool: string) {
  const t = tool.replace(new RegExp(`^${plugin}_`), "").replace(/^browser_/, "").replace(/_/g, " ");
  return t.charAt(0).toUpperCase() + t.slice(1);
}

type Mode = "ask" | "auto" | "custom";
function modeOf(p: PluginInfo): Mode {
  if (p.auto_all) return "auto";
  return p.tools.some((t) => !t.read_only && t.auto_approve) ? "custom" : "ask";
}

function PluginRow({
  p,
  open,
  onToggleOpen,
  run,
  patch,
}: {
  p: PluginInfo;
  open: boolean;
  onToggleOpen: () => void;
  run: (action: () => Promise<void>) => Promise<void>;
  patch: (name: string, f: (p: PluginInfo) => PluginInfo) => void;
}) {
  const [showReadOnly, setShowReadOnly] = useState(false);
  const actions = p.tools.filter((t) => !t.read_only);
  const readOnly = p.tools.filter((t) => t.read_only);
  const mode = modeOf(p);
  const autoCount = actions.filter((t) => t.auto_approve).length;
  const starting = p.status === "starting";

  const setMode = (all: boolean) => {
    // Show it at once; the backend saves it without restarting the plugin.
    patch(p.name, (x) => ({ ...x, auto_all: all, tools: x.tools.map((t) => (t.read_only ? t : { ...t, auto_approve: all })) }));
    run(() => api.pluginSetAutoApproveAll(p.name, all));
  };
  const setTool = (tool: string, auto: boolean) => {
    patch(p.name, (x) => ({ ...x, auto_all: false, tools: x.tools.map((t) => (t.name === tool ? { ...t, auto_approve: auto } : t)) }));
    run(() => api.pluginSetAutoApprove(p.name, tool, auto));
  };

  return (
    <li className={`plugin ${open ? "open" : ""}`}>
      <div className="plugin-row" onClick={onToggleOpen} role="button" tabIndex={0} aria-expanded={open} onKeyDown={(e) => e.key === "Enter" && onToggleOpen()}>
        <span className={`dot ${p.status}`} />
        <div className="plugin-main">
          <div className="plugin-name">{p.name}</div>
          <div className="muted tiny">
            {p.status === "running" || p.status === "sleeping"
              ? `${p.status === "sleeping" ? "Asleep, wakes when needed" : `${p.tools.length} tools`} · ${mode === "auto" ? "runs without asking" : mode === "custom" ? `${autoCount} of ${actions.length} actions run without asking` : "asks before acting"}`
              : p.status === "error"
                ? p.detail
                : p.status === "starting"
                  ? "Starting…"
                  : "Off"}
          </div>
        </div>
        <label className="switch" onClick={(e) => e.stopPropagation()} title={p.status === "disabled" ? "Turn on" : "Turn off"}>
          <input type="checkbox" checked={p.status !== "disabled"} onChange={(e) => run(() => api.pluginSetEnabled(p.name, e.target.checked))} />
          <span />
        </label>
        <span className="plugin-chev" aria-hidden>
          <ChevronDownIcon size={16} />
        </span>
      </div>

      {open && (
        <div className="plugin-detail">
          {p.name === "browser" && (
            <div className="plugin-block">
              <BrowserSetup run={run} />
            </div>
          )}

          {actions.length > 0 && (
            <div className="plugin-block">
              <div className="block-head">
                <div>
                  <div className="block-title">Permissions</div>
                  <div className="muted tiny">
                    {mode === "auto"
                      ? "Every action runs right away, without asking you."
                      : mode === "ask"
                        ? "Every action waits for your OK."
                        : `Custom: ${autoCount} of ${actions.length} actions run without asking.`}
                  </div>
                </div>
                <div className="seg-inline mode-pick" role="radiogroup" aria-label={`${p.name} permissions`}>
                  <button role="radio" aria-checked={mode === "ask"} className={mode === "ask" ? "active" : ""} onClick={() => setMode(false)} disabled={starting}>
                    Ask first
                  </button>
                  <button role="radio" aria-checked={mode === "auto"} className={mode === "auto" ? "active" : ""} onClick={() => setMode(true)} disabled={starting}>
                    Auto
                  </button>
                </div>
              </div>
              <ul className="tool-list">
                {actions.map((t) => (
                  <li key={t.name}>
                    <div className="tool-text">
                      <div className="tool-name" title={t.name}>
                        {toolLabel(p.name, t.name)}
                      </div>
                      {t.description && <div className="muted tiny tool-desc">{t.description}</div>}
                    </div>
                    <span className={`tool-state ${t.auto_approve ? "on" : ""}`}>{t.auto_approve ? "Auto" : "Asks"}</span>
                    <label className="switch small" title={t.auto_approve ? "Runs without asking" : "Asks first"}>
                      <input type="checkbox" checked={t.auto_approve} disabled={starting} onChange={(e) => setTool(t.name, e.target.checked)} />
                      <span />
                    </label>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {readOnly.length > 0 && (
            <div className="plugin-block">
              <button className="disclosure" onClick={() => setShowReadOnly(!showReadOnly)} aria-expanded={showReadOnly}>
                <span>
                  {readOnly.length} read-only tool{readOnly.length > 1 ? "s" : ""} always run
                </span>
                <span className={`chev ${showReadOnly ? "up" : ""}`}>
                  <ChevronDownIcon size={14} />
                </span>
              </button>
              {showReadOnly && <p className="readonly-list">{readOnly.map((t) => toolLabel(p.name, t.name)).join(" · ")}</p>}
            </div>
          )}

          <div className="plugin-block plugin-foot">
            <code className="cmd">{p.command}</code>
            {p.log.length > 0 && p.status === "error" && <pre className="log">{p.log.slice(-6).join("\n")}</pre>}
            <button className="btn ghost small danger" onClick={() => run(() => api.pluginRemove(p.name))}>
              <TrashIcon size={14} /> Remove plugin
            </button>
          </div>
        </div>
      )}
    </li>
  );
}

export default function Plugins() {
  const [plugins, setPlugins] = useState<PluginInfo[]>([]);
  const [open, setOpen] = useState<string | null>(() => (import.meta.env.DEV ? new URLSearchParams(location.search).get("openPlugin") : null));
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ name: "", command: "", triggers: "" });
  const [error, setError] = useState<string | null>(null);
  const [appClis, setAppClis] = useState<AppCli[] | null>(null);
  // While a plugin restarts it briefly reports no tools; keep showing the last
  // known ones so the page doesn't collapse and jump.
  const lastTools = useRef(new Map<string, PluginInfo["tools"]>());
  const scanAppClis = () => {
    setAppClis(null);
    api.appClis().then(setAppClis);
  };
  useEffect(scanAppClis, []);

  useEffect(() => {
    const refresh = () =>
      api.pluginsInfo().then((list) =>
        setPlugins(
          list.map((p) => {
            if (p.tools.length) lastTools.current.set(p.name, p.tools);
            else if (p.status === "starting") return { ...p, tools: lastTools.current.get(p.name) ?? [] };
            return p;
          }),
        ),
      );
    refresh();
    const un = listen("plugins://changed", refresh);
    return () => {
      un.then((f) => f());
    };
  }, []);

  async function run(action: () => Promise<void>) {
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(String(e));
      api.pluginsInfo().then(setPlugins);
    }
  }

  const patch = (name: string, f: (p: PluginInfo) => PluginInfo) => setPlugins((all) => all.map((p) => (p.name === name ? f(p) : p)));

  async function add() {
    await run(async () => {
      await api.pluginAdd(form.name, form.command, form.triggers);
      setForm({ name: "", command: "", triggers: "" });
      setAdding(false);
    });
  }

  const presets = PRESETS.filter((x) => !plugins.some((p) => p.name === x.name));

  return (
    <>
      <section className="card">
        <div className="card-head">
          <div className="card-title">
            <PlugIcon size={18} /> Plugins
          </div>
          <div className="card-actions">
            <button className="icon-btn" title="Restart plugins" aria-label="Restart plugins" onClick={() => run(api.pluginsReload)}>
              <RefreshIcon size={16} />
            </button>
          </div>
        </div>
        <p className="muted small card-lead">
          Plugins are MCP servers, the same ones Claude Desktop uses. Their tools load when your message mentions a trigger word. Open one to choose what
          runs without asking.
        </p>

        {plugins.length > 0 && (
          <ul className="plugin-list">
            {plugins.map((p) => (
              <PluginRow key={p.name} p={p} open={open === p.name} onToggleOpen={() => setOpen(open === p.name ? null : p.name)} run={run} patch={patch} />
            ))}
          </ul>
        )}

        {presets.length > 0 && (
          <div className="card-section">
            <div className="section-label">Suggested</div>
            {presets.map((x) => (
              <div key={x.name} className="preset">
                <div className="plugin-main">
                  <div className="plugin-name">{x.label}</div>
                  <div className="muted tiny">{x.hint}</div>
                </div>
                <button className="btn ghost small" onClick={() => run(() => ("install" in x ? x.install() : api.pluginAdd(x.name, x.command, x.triggers)))}>
                  Add
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="card-section">
          {adding ? (
            <div className="form">
              <div className="section-label">Add a plugin</div>
              <label>
                Name
                <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="files" />
              </label>
              <label>
                Command
                <input value={form.command} onChange={(e) => setForm({ ...form, command: e.target.value })} placeholder="npx -y @modelcontextprotocol/server-filesystem ~/Documents" />
              </label>
              <label>
                Trigger words
                <input value={form.triggers} onChange={(e) => setForm({ ...form, triggers: e.target.value })} placeholder="files, folder, document" />
              </label>
              <div className="examples">
                {EXAMPLES.map((x) => (
                  <button key={x.name} className="chip-btn" onClick={() => setForm(x)}>
                    {x.name}
                  </button>
                ))}
              </div>
              <div className="form-actions">
                <button className="btn primary" disabled={!form.name.trim() || !form.command.trim()} onClick={add}>
                  Add plugin
                </button>
                <button className="btn ghost" onClick={() => setAdding(false)}>
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <div className="form-actions flush">
              <button className="btn ghost small" onClick={() => setAdding(true)}>
                + Add plugin
              </button>
              <button className="btn link small" onClick={() => api.openConfigDir()}>
                Open config folder
              </button>
            </div>
          )}
        </div>
        {error && <p className="error-text">{error}</p>}
      </section>

      <section className="card">
        <div className="card-head">
          <div className="card-title">
            <TerminalIcon size={18} /> App CLIs
          </div>
          <div className="card-actions">
            <button className="icon-btn" title="Look again" aria-label="Look again" onClick={scanAppClis}>
              <RefreshIcon size={16} />
            </button>
          </div>
        </div>
        <p className="muted small card-lead">
          <a href="#" onClick={(e) => (e.preventDefault(), api.openLink("https://github.com/HKUDS/CLI-Anything"))}>
            CLI-Anything
          </a>{" "}
          commands let Fanta drive GIMP, LibreOffice, Blender, Inkscape, OBS and more. Running one always asks you first.
        </p>
        {appClis === null ? (
          <p className="muted small empty-line">Looking…</p>
        ) : appClis.length === 0 ? (
          <p className="muted small empty-line">
            None installed. In a terminal: <code>pip install cli-anything-hub</code>, then <code>cli-hub install gimp</code> (or libreoffice, blender…).
          </p>
        ) : (
          <ul className="plugin-list">
            {appClis.map((c) => (
              <li key={c.app} className="plugin">
                <div className="plugin-row static">
                  <span className="dot running" />
                  <div className="plugin-main">
                    <div className="plugin-name">{c.app}</div>
                    <div className="muted tiny">{c.description ?? c.path}</div>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
