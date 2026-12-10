// Settings, kept simple: a short list of sections; each opens one page of plain
// rows (what it is, one line about it, the control on the right).
import { ReactNode, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { api, Grant, PluginInfo, Prefs } from "../../api";
import { FANTA } from "../../ui/fanta";
import {
  ArrowLeftIcon,
  ChevronDownIcon,
  CpuIcon,
  GearIcon,
  GlobeIcon,
  MicIcon,
  PlugIcon,
  ShieldIcon,
  SparkIcon,
  TrashIcon,
  UserIcon,
} from "../../ui/Icons";
import Brain from "../Brain";
import Connections from "../../Connections";
import Plugins, { BrowserSetup } from "../Plugins";
import SoundSettings from "../SoundSettings";
import VoiceSettings from "../VoiceSettings";
import "./settings.css";

type Page = "general" | "fanta" | "model" | "voice" | "connections" | "permissions" | "plugins" | "about";

const PAGES: { id: Page; title: string; about: string; icon: ReactNode }[] = [
  { id: "general", title: "General", about: "Stealth mode, sounds, message bubbles", icon: <GearIcon size={18} /> },
  { id: "fanta", title: "Fanta", about: "Her name and how she talks", icon: <SparkIcon size={18} /> },
  { id: "model", title: "Model", about: "What she thinks with", icon: <CpuIcon size={18} /> },
  { id: "voice", title: "Voice", about: "Talk to her, hear her answer", icon: <MicIcon size={18} /> },
  { id: "connections", title: "Connections", about: "Outlook, Teams and your browser", icon: <GlobeIcon size={18} /> },
  { id: "permissions", title: "Permissions", about: "What she can do without asking", icon: <ShieldIcon size={18} /> },
  { id: "plugins", title: "Plugins", about: "Add or remove MCP tools", icon: <PlugIcon size={18} /> },
  { id: "about", title: "About", about: "Version and config files", icon: <UserIcon size={18} /> },
];

/** One setting: what it is and what it does on the left, its control on the right. */
export function Row({ title, about, children }: { title: ReactNode; about?: ReactNode; children?: ReactNode }) {
  return (
    <div className="set-row">
      <div className="set-row-text">
        <div className="set-row-title">{title}</div>
        {about && <div className="set-row-about">{about}</div>}
      </div>
      {children && <div className="set-row-control">{children}</div>}
    </div>
  );
}

function Switch({ checked, onChange, label }: { checked: boolean; onChange: (on: boolean) => void; label: string }) {
  return (
    <label className="switch" title={label}>
      <input type="checkbox" checked={checked} aria-label={label} onChange={(e) => onChange(e.target.checked)} />
      <span />
    </label>
  );
}

function usePrefs() {
  const [prefs, setPrefs] = useState<Prefs | null>(null);
  useEffect(() => {
    const refresh = () => api.prefsGet().then(setPrefs);
    refresh();
    const un = listen("prefs://changed", refresh);
    return () => {
      un.then((f) => f());
    };
  }, []);
  return prefs;
}

function General({ prefs }: { prefs: Prefs }) {
  return (
    <>
      <div className="set-group">
        <Row title="Stealth mode" about="Fanta shrinks to a small icon in the top-right corner. Click it and the chat drops down below it.">
          <Switch checked={prefs.stealth} label="Stealth mode" onChange={(on) => api.stealthSet(on)} />
        </Row>
        <Row title="Message bubbles" about="When a new message comes in, Fanta can show it in a speech bubble.">
          <div className="seg-inline">
            {(["messages", "urgent", "off"] as const).map((m) => (
              <button key={m} className={prefs.bubbles === m ? "active" : ""} onClick={() => api.bubblesSet(m)}>
                {m === "messages" ? "Chats" : m === "urgent" ? "Urgent" : "Off"}
              </button>
            ))}
          </div>
        </Row>
      </div>
      <SoundSettings />
    </>
  );
}

const TONES = [
  { id: "cheerful", label: "Cheerful", about: "Bright and encouraging, a little dramatic" },
  { id: "casual", label: "Casual", about: "Relaxed and friendly, like a good friend" },
  { id: "calm", label: "Calm", about: "Gentle and steady, good for deep work" },
  { id: "playful", label: "Playful", about: "Teasing anime energy, with plenty of kaomoji" },
];

function FantaPage({ prefs }: { prefs: Prefs }) {
  const [name, setName] = useState(prefs.name);
  const [tone, setTone] = useState(prefs.tone);
  const [saved, setSaved] = useState(false);
  const dirty = name.trim() !== prefs.name || tone !== prefs.tone;
  return (
    <>
      <div className="set-group">
        <Row title="Name" about="What she calls herself.">
          <input className="set-input" value={name} maxLength={24} onChange={(e) => setName(e.target.value)} aria-label="Name" />
        </Row>
        <div className="set-row column">
          <div className="set-row-text">
            <div className="set-row-title">How she talks</div>
            <div className="set-row-about">Shapes every reply, brief and nudge.</div>
          </div>
          <div className="tone-pick" role="radiogroup" aria-label="How she talks">
            {TONES.map((t) => (
              <button key={t.id} role="radio" aria-checked={tone === t.id} className={tone === t.id ? "on" : ""} onClick={() => setTone(t.id)}>
                <b>{t.label}</b>
                <span>{t.about}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="set-actions">
        <button
          className="btn primary"
          disabled={!dirty || !name.trim()}
          onClick={async () => {
            await api.personaSet(name.trim(), tone);
            setSaved(true);
          }}
        >
          Save
        </button>
        {saved && (
          <>
            <span className="muted small">{FANTA.saved()} She'll sound like this after a restart.</span>
            <button className="btn ghost" onClick={() => api.restartApp()}>
              Restart now
            </button>
          </>
        )}
      </div>
      <p className="set-footnote">
        Her workday, pomodoro length and notification rules live in <code>persona.yaml</code>.{" "}
        <button className="btn link small inline-link" onClick={() => api.openConfigDir()}>
          Open config folder
        </button>
      </p>
    </>
  );
}

function Permissions() {
  const [grants, setGrants] = useState<Grant[]>([]);
  const [plugins, setPlugins] = useState<PluginInfo[]>([]);
  useEffect(() => {
    const refresh = () => {
      api.grantsList().then(setGrants);
      api.pluginsInfo().then(setPlugins);
    };
    refresh();
    const subs = [listen("grants://changed", refresh), listen("plugins://changed", refresh)];
    return () => subs.forEach((p) => p.then((f) => f()));
  }, []);

  return (
    <>
      <p className="set-lead">
        Reading files and running commands never asks. Opening apps and sites, and browser or desktop actions, ask once: pick{" "}
        <b>Always allow</b> and she won't ask again. Deleting or overwriting anything, and sending messages for you, always ask.
      </p>
      <h3 className="set-h">Always allowed</h3>
      <div className="set-group">
        {grants.length === 0 && <div className="set-empty">{FANTA.grantsEmpty}</div>}
        {grants.map((g) => (
          <Row key={`${g.kind}:${g.key}`} title={g.label} about={g.kind === "site" ? "Website" : "App"}>
            <button className="icon-btn" title="Remove" aria-label={`Remove ${g.label}`} onClick={() => api.grantRemove(g.kind, g.key)}>
              <TrashIcon size={15} />
            </button>
          </Row>
        ))}
      </div>
      {plugins.some((p) => p.tools.some((t) => !t.read_only)) && (
        <>
          <h3 className="set-h">Plugins</h3>
          <div className="set-group">
            {plugins
              .filter((p) => p.tools.some((t) => !t.read_only))
              .map((p) => {
                const actions = p.tools.filter((t) => !t.read_only);
                const auto = actions.filter((t) => t.auto_approve).length;
                return (
                  <Row
                    key={p.name}
                    title={p.name}
                    about={p.auto_all ? "Every action runs without asking" : auto ? `${auto} of ${actions.length} actions run without asking` : "Asks before each action"}
                  >
                    <div className="seg-inline">
                      <button className={!p.auto_all ? "active" : ""} onClick={() => api.pluginSetAutoApproveAll(p.name, false)}>
                        Ask
                      </button>
                      <button className={p.auto_all ? "active" : ""} onClick={() => api.pluginSetAutoApproveAll(p.name, true)}>
                        Auto
                      </button>
                    </div>
                  </Row>
                );
              })}
          </div>
        </>
      )}
    </>
  );
}

function About({ prefs }: { prefs: Prefs }) {
  return (
    <div className="set-group">
      <Row title="Version" about={`${prefs.name} ${prefs.version}`} />
      <Row title="Config folder" about="persona.yaml, plugins (mcp.json) and Fanta's desktop helper.">
        <button className="btn ghost small" onClick={() => api.openConfigDir()}>
          Open
        </button>
      </Row>
      <Row title="Restart" about="Applies changes to her name, talk style or persona.yaml.">
        <button className="btn ghost small" onClick={() => api.restartApp()}>
          Restart
        </button>
      </Row>
    </div>
  );
}

function Connect() {
  const [error, setError] = useState<string | null>(null);
  const run = async (action: () => Promise<void>) => {
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(String(e));
    }
  };
  return (
    <>
      <Connections />
      <h3 className="set-h">Browser</h3>
      <BrowserSetup run={run} />
      {error && <p className="error-text">{error}</p>}
    </>
  );
}

export default function Settings({ wide, onClose }: { wide: boolean; onClose: () => void }) {
  const prefs = usePrefs();
  const [page, setPage] = useState<Page | null>(wide ? "general" : null);
  useEffect(() => {
    if (wide && !page) setPage("general");
  }, [wide, page]);
  const info = PAGES.find((p) => p.id === page);

  const body =
    !prefs || !page ? null : page === "general" ? (
      <General prefs={prefs} />
    ) : page === "fanta" ? (
      <FantaPage prefs={prefs} />
    ) : page === "model" ? (
      <Brain />
    ) : page === "voice" ? (
      <VoiceSettings />
    ) : page === "connections" ? (
      <Connect />
    ) : page === "permissions" ? (
      <Permissions />
    ) : page === "plugins" ? (
      <Plugins />
    ) : (
      <About prefs={prefs} />
    );

  const list = (
    <nav className="set-nav" aria-label="Settings">
      {PAGES.map((p) => (
        <button key={p.id} className={page === p.id ? "on" : ""} onClick={() => setPage(p.id)}>
          <span className="set-nav-icon">{p.icon}</span>
          <span className="set-nav-text">
            <b>{p.title}</b>
            <span>{p.about}</span>
          </span>
          {!wide && (
            <span className="set-nav-chev">
              <ChevronDownIcon size={15} />
            </span>
          )}
        </button>
      ))}
    </nav>
  );

  if (wide) {
    return (
      <div className="settings2 wide">
        {list}
        <div className="set-page" key={page}>
          <h2 className="set-title">{info?.title}</h2>
          {body}
        </div>
      </div>
    );
  }
  return (
    <div className="settings2">
      <header className="set-top">
        <button className="icon-btn" aria-label="Back" title="Back" onClick={() => (page ? setPage(null) : onClose())}>
          <ArrowLeftIcon size={18} />
        </button>
        <h2>{info?.title ?? "Settings"}</h2>
      </header>
      {page ? (
        <div className="set-page" key={page}>
          {body}
        </div>
      ) : (
        list
      )}
    </div>
  );
}
