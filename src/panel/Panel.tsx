import React, { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { emit } from "@tauri-apps/api/event";
import { api, CalEvent, FocusFinished, Incoming, Persona, toTs } from "../api";
import { celebration, Celebration } from "../ui/celebrate";
import CalendarView from "../CalendarView";
import Character from "../companion/Character";
import "../companion/character.css";
import { useMood } from "../companion/useMood";
import Connections from "../Connections";
import Inbox from "../Inbox";
import Tasks from "../Tasks";
import { ArrowLeftIcon, ReplyIcon, CalendarIcon, ChatIcon, CloseIcon, GearIcon, InboxIcon, MaximizeIcon, MinimizeIcon, RestoreIcon, TasksIcon, TeachIcon, TomatoIcon, UserIcon } from "../ui/Icons";
import { Burst, Petals, Sparkle, Twinkles } from "../ui/kawaii";
import Chat from "./Chat";
import { FocusPill, mmss, OPEN_FOCUS_EVENT, useFocusNote, useFocusStatus } from "./focus";
import FocusView from "./FocusView";
import Brain from "./Brain";
import Plugins from "./Plugins";
import SoundSettings from "./SoundSettings";
import Teach from "./Teach";
import VoiceSettings from "./VoiceSettings";
import "./panel.css";

type View = "chat" | "focus" | "tasks" | "inbox" | "calendar" | "teach" | "settings";

function useStatusLine(name: string, openTasks: number) {
  const { status, remaining } = useFocusStatus();
  const [next, setNext] = useState<CalEvent | null>(null);
  useEffect(() => {
    const refresh = async () => {
      const now = new Date();
      const later = new Date(now.getTime() + 2 * 3600_000);
      const events = await api.calendarEvents(toTs(now), toTs(later)).catch(() => []);
      setNext(events.find((e) => !e.all_day && e.response !== "declined" && e.start_at >= toTs(now)) ?? null);
    };
    refresh();
    const un = listen("calendar://changed", refresh);
    const t = setInterval(refresh, 60_000);
    return () => {
      un.then((f) => f());
      clearInterval(t);
    };
  }, []);
  const s = status?.active;
  if (s?.paused_at) return `Paused · ${mmss(remaining)} left`;
  if (s?.kind === "focus") return `Focusing · ${mmss(remaining)} left`;
  if (s) return `${s.kind === "long_break" ? "Long break" : "On a break"} · ${mmss(remaining)}`;
  if (next) return `Next: ${next.subject} at ${next.start_at.slice(11, 16)}`;
  if (openTasks > 0) return `${openTasks} task${openTasks > 1 ? "s" : ""} open`;
  return `${name} is here for you`;
}

function SettingsSection({ title, about, children }: { title: string; about: string; children: React.ReactNode }) {
  return (
    <section className="settings-section">
      <header className="settings-section-head">
        <h3>{title}</h3>
        <p>{about}</p>
      </header>
      <div className="settings-section-body">{children}</div>
    </section>
  );
}

export default function Panel() {
  const [persona, setPersona] = useState<Persona | null>(null);
  // ?tab= lets the dev preview open a specific view.
  const [view, setView] = useState<View>(() => (new URLSearchParams(location.search).get("tab") as View) || "chat");
  const [openTasks, setOpenTasks] = useState(0);
  const [unseen, setUnseen] = useState(0);
  const note = useFocusNote();
  // The panel window stays mounted while hidden; only count the Inbox as "read" when it's on screen.
  const [shown, setShown] = useState(true);
  // Enlarged: the panel fills the screen, with the tabs down the side.
  const [expanded, setExpanded] = useState(false);
  const mood = useMood();
  const name = persona?.name ?? "Fanta";
  const statusLine = useStatusLine(name, openTasks);
  const onCount = useCallback((n: number) => setOpenTasks(n), []);
  // A new message while the panel is open shows here, since Fanta's own bubble is hidden then.
  const [incoming, setIncoming] = useState<Incoming | null>(() =>
    import.meta.env.DEV && location.search.includes("msgDemo")
      ? ({ id: 9, source: "Teams", app: "Google Chrome", title: "Sughanya", sender: "Sughanya", chat: "webapp-team", text: "Can you review the login PR before the 6pm build? It's blocking QA.", body: "", category: "pending", watched: null, context: [] } as unknown as Incoming)
      : null,
  );
  const incomingTimer = useRef<number | undefined>(undefined);
  // A timer ran out while the panel is open: Fanta's bubble is hidden, so celebrate here.
  const [party, setParty] = useState<Celebration | null>(() => {
    const demo = import.meta.env.DEV ? new URLSearchParams(location.search).get("partyDemo") : null;
    if (!demo) return null;
    return celebration({ kind: demo === "back" ? "short_break" : "focus", today: demo === "goal" ? 8 : 5, goal: 8, next: demo === "back" ? "focus" : "short_break", next_minutes: demo === "back" ? 25 : 5, auto_started: false });
  });
  const partyTimer = useRef<number | undefined>(undefined);
  const live = useRef({ shown: true, view, persona: null as Persona | null });
  live.current = { shown, view, persona };

  useEffect(() => {
    api.persona().then(setPersona);
    api.panelExpanded().then((e) => setExpanded(!!e));
    const refreshUnseen = () => api.inboxUnseen().then(setUnseen);
    refreshUnseen();
    const subs = [
      listen("inbox://changed", refreshUnseen),
      listen<boolean>("panel://visible", (e) => setShown(e.payload)),
      listen<FocusFinished>("focus://finished", (e) => {
        if (!live.current.shown) return;
        setParty(celebration(e.payload));
        clearTimeout(partyTimer.current);
        partyTimer.current = window.setTimeout(() => setParty(null), 14_000);
      }),
      listen<Incoming>("inbox://new", (e) => {
        const m = e.payload;
        const { shown, view, persona } = live.current;
        const mode = persona?.notifications.bubbles ?? "messages";
        if (!shown || view === "inbox" || m.category === "ignore" || mode === "off") return;
        if (mode === "urgent" && m.category !== "urgent" && !m.watched) return;
        setIncoming(m);
        clearTimeout(incomingTimer.current);
        incomingTimer.current = window.setTimeout(() => setIncoming(null), 12_000);
      }),
      listen<boolean>("panel://expanded", (e) => setExpanded(e.payload)),
      listen("ui://reply-to", () => setView("chat")),
      listen("ui://open-settings", () => setView("settings")),
    ];
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && api.hidePanel();
    window.addEventListener("keydown", onKey);
    const openFocus = () => setView("focus");
    window.addEventListener(OPEN_FOCUS_EVENT, openFocus);
    return () => {
      subs.forEach((p) => p.then((f) => f()));
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(OPEN_FOCUS_EVENT, openFocus);
    };
  }, []);

  const tabs: {
    id: View;
    label: string;
    icon: React.ReactNode;
    badge?: number;
    about?: string;
  }[] = [
    {
      id: "chat",
      label: "Chat",
      icon: <ChatIcon size={18} />,
      about: `Ask ${name} to plan, remind or take care of something`,
    },
    {
      id: "focus",
      label: "Focus",
      icon: <TomatoIcon size={18} />,
      about: "Pomodoro timer and how your focus is going",
    },
    {
      id: "tasks",
      label: "Tasks",
      icon: <TasksIcon size={18} />,
      badge: openTasks,
      about: openTasks ? `${openTasks} open` : "All clear",
    },
    {
      id: "inbox",
      label: "Inbox",
      icon: <InboxIcon size={18} />,
      badge: unseen,
      about: unseen ? `${unseen} new since you last looked` : "Messages from your notifications, sorted",
    },
    {
      id: "calendar",
      label: "Calendar",
      icon: <CalendarIcon size={18} />,
      about: "Today and tomorrow",
    },
    {
      id: "teach",
      label: "Teach",
      icon: <TeachIcon size={18} />,
      about: "Learn anything through diagrams and small steps",
    },
  ];
  const page =
    view === "settings"
      ? {
          label: "Settings",
          about: "Brain, voice, sounds, connections and plugins",
        }
      : tabs.find((t) => t.id === view)!;

  const toggleSize = () => {
    setExpanded(!expanded);
    api.expandPanel(!expanded);
  };
  // Minimize tucks the panel back into Fanta; shrink it out first so it doesn't just blink away.
  const [tucking, setTucking] = useState(false);
  const minimize = () => {
    setTucking(true);
    setTimeout(() => api.minimizePanel().finally(() => setTucking(false)), 150);
  };

  // The header is a handle for Fanta and the panel together: dragging it moves her
  // and the panel follows, so it can't be pulled away on its own. Double-click enlarges.
  const press = useRef<{ x: number; y: number } | null>(null);
  const onHeadDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
    if (!expanded) press.current = { x: e.screenX, y: e.screenY };
  };
  const onHeadMove = (e: React.PointerEvent) => {
    const p = press.current;
    if (!p) return;
    if (!(e.buttons & 1)) {
      press.current = null;
      return;
    }
    if (Math.hypot(e.screenX - p.x, e.screenY - p.y) > 4) {
      press.current = null;
      api.dragCompanion();
    }
  };

  return (
    <div className={`panel ${expanded ? "expanded" : ""} ${tucking ? "tucking" : ""}`}>
      <header
        className="panel-head"
        onPointerDown={onHeadDown}
        onPointerMove={onHeadMove}
        onPointerUp={() => (press.current = null)}
        onDoubleClick={(e) => !(e.target as HTMLElement).closest("button") && toggleSize()}
      >
        <div className="head-avatar-wrap">
          <div className="head-avatar">
            <Character mood={mood} size={34} face />
          </div>
          <Sparkle size={10} tone="gold" className="head-kira kw-twinkle-inline" />
        </div>
        <div className="head-text">
          <div className="head-name">{name}</div>
          <div className="head-status">{statusLine}</div>
        </div>
        <FocusPill />
        {!expanded && (
          <button
            className={`icon-btn ${view === "settings" ? "active" : ""}`}
            title="Settings"
            aria-label="Settings"
            onClick={() => setView(view === "settings" ? "chat" : "settings")}
          >
            <GearIcon size={18} />
          </button>
        )}
        <div className="win-controls">
          <button className="icon-btn" title={`Minimize into ${name}`} aria-label="Minimize" onClick={minimize}>
            <MinimizeIcon size={17} />
          </button>
          <button
            className="icon-btn"
            title={expanded ? "Back to normal size" : "Enlarge"}
            aria-label={expanded ? "Restore size" : "Enlarge"}
            onClick={toggleSize}
          >
            {expanded ? <RestoreIcon size={16} /> : <MaximizeIcon size={16} />}
          </button>
          <button className="icon-btn close" title="Close (Esc)" aria-label="Close" onClick={() => api.hidePanel()}>
            <CloseIcon size={17} />
          </button>
        </div>
      </header>

      {(view !== "settings" || expanded) && (
        <nav className="seg">
          {tabs.map((t) => (
            <button key={t.id} className={view === t.id ? "active" : ""} onClick={() => setView(t.id)} title={t.label}>
              {t.icon}
              <span>{t.label}</span>
              {!!t.badge && <em>{t.badge > 9 ? "9+" : t.badge}</em>}
              {view === t.id && <Sparkle size={8} tone="pink" className="tab-star" />}
            </button>
          ))}
          {expanded && (
            <>
              <div className="side-spacer" />
              <button className={view === "settings" ? "active" : ""} onClick={() => setView("settings")}>
                <GearIcon size={18} />
                <span>Settings</span>
              </button>
            </>
          )}
        </nav>
      )}

      {expanded && (
        <div className="page-title">
          <h1>{page.label}</h1>
          {page.about && <p>{page.about}</p>}
        </div>
      )}

      {party && (
        <div className="celebrate-overlay" onClick={() => setParty(null)}>
          <div className={`celebrate-card tone-${party.tone}`} role="alertdialog" aria-label={party.title} onClick={(e) => e.stopPropagation()}>
            <Petals count={10} />
            <Twinkles count={8} />
            <div className="celebrate-buddy">
              <Character mood={party.mood} size={112} />
              <Burst count={16} spread={95} big />
            </div>
            <div className="celebrate-kaomoji">{party.kaomoji}</div>
            <h2>{party.title}</h2>
            <p>{party.text}</p>
            <div className="celebrate-actions">
              {party.primary && (
                <button
                  className="btn primary"
                  autoFocus
                  onClick={() => {
                    party.primary!.run();
                    setParty(null);
                  }}
                >
                  {party.primary.label}
                </button>
              )}
              <button
                className="btn ghost"
                autoFocus={!party.primary}
                onClick={() => {
                  party.secondary?.run();
                  setParty(null);
                }}
              >
                {party.secondary?.label ?? "Yay!"}
              </button>
            </div>
          </div>
        </div>
      )}

      {incoming && (
        <div className={`msg-callout ${incoming.category === "urgent" ? "urgent" : ""}`} role="status">
          <Sparkle size={11} tone="pink" className="msg-callout-kira kw-pop" />
          <div className="msg-callout-body">
            <div className="msg-callout-head">
              <b>{incoming.sender ?? incoming.title}</b>
              <span>{[incoming.chat, incoming.source].filter(Boolean).join(" · ")}</span>
            </div>
            <div className="msg-callout-text">{incoming.text ?? incoming.body}</div>
            <div className="msg-callout-actions">
              {incoming.source === "Teams" && (
                <button
                  className="btn primary small"
                  onClick={() => {
                    emit("ui://reply-to", { id: incoming.id, sender: incoming.sender ?? incoming.title, chat: incoming.chat, text: incoming.text ?? incoming.body });
                    setIncoming(null);
                  }}
                >
                  <ReplyIcon size={13} /> Reply
                </button>
              )}
              <button
                className="btn ghost small"
                onClick={() => {
                  setView("inbox");
                  setIncoming(null);
                }}
              >
                Open inbox
              </button>
            </div>
          </div>
          <button className="icon-btn" aria-label="Dismiss" title="Dismiss" onClick={() => setIncoming(null)}>
            <CloseIcon size={15} />
          </button>
        </div>
      )}

      {note && (
        <div className="toast">
          <Sparkle size={12} tone="gold" className="kw-pop" />
          <span>{note}</span>
        </div>
      )}

      <main className="panel-body">
        <div className={view === "chat" ? "view chat-host" : "view chat-host hidden"}>
          <Chat name={name} />
        </div>
        <div className={view === "focus" ? "view scroll wide" : "view hidden"}>
          <FocusView visible={shown && view === "focus"} />
        </div>
        <div className={view === "tasks" ? "view scroll" : "view hidden"}>
          <Tasks onCount={onCount} />
        </div>
        <div className={view === "inbox" ? "view scroll" : "view hidden"}>
          <Inbox visible={shown && view === "inbox"} />
        </div>
        <div className={view === "calendar" ? "view scroll" : "view hidden"}>
          <CalendarView onConnect={() => setView("settings")} />
        </div>
        <div className={view === "teach" ? "view teach-view" : "view teach-view hidden"}>
          <Teach mood={mood} />
        </div>
        {view === "settings" && (
          <div className="view scroll wide settings">
            <div className="settings-head">
              <button className="icon-btn" title="Back" aria-label="Back" onClick={() => setView("chat")}>
                <ArrowLeftIcon size={18} />
              </button>
              <h2>Settings</h2>
            </div>
            <div className="settings-page">
              <SettingsSection title="Assistant" about={`How ${name} thinks, talks and sounds.`}>
                <Brain />
                <VoiceSettings />
                <SoundSettings />
                <section className="card">
                  <div className="card-title">
                    <UserIcon size={18} /> Personality
                  </div>
                  <p className="muted small card-lead">
                    Name, tone, workday, pomodoro length, notification rules and the model live in <code>persona.yaml</code>. Edit it and restart {name}.
                  </p>
                  <div className="form-actions">
                    <button className="btn ghost small" onClick={() => api.openConfigDir()}>
                      Open config folder
                    </button>
                  </div>
                </section>
              </SettingsSection>
              <SettingsSection title="Accounts" about="Calendar and Teams, for meeting heads-ups and replies.">
                <Connections />
              </SettingsSection>
              <SettingsSection title="Plugins & permissions" about={`What ${name} can do on your computer, and what needs your OK first.`}>
                <Plugins />
              </SettingsSection>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
