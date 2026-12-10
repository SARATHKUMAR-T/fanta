import { useEffect, useRef, useState } from "react";
import { emit, listen } from "@tauri-apps/api/event";
import { api, ApprovalRequest, CompanionLayout, FocusFinished, FocusStatus, InboxItem, Incoming, parseTs, Persona, ReplyTarget } from "../api";
import { celebration, Celebration } from "../ui/celebrate";
import { Burst, Twinkles } from "../ui/kawaii";
import { FANTA, welcomeBack } from "../ui/fanta";
import Character from "./Character";
import { NewMessage, UI_EVENTS, useMood } from "./useMood";
import "./character.css";
import "./companion.css";

type Bubble = {
  kind: "info" | "alert" | "message" | "team" | "celebrate";
  title?: string;
  meta?: string;
  /** Earlier messages in the same chat, shown above `text`. */
  context?: { who: string; text: string }[];
  /** Who wrote `text`, for chat messages. */
  sender?: string;
  /** Identifies the chat, so a follow-up message joins this bubble's thread. */
  chatKey?: string;
  text: string;
  more?: number;
  /** A Teams message that can be replied to. */
  reply?: ReplyTarget;
  /** An approval waiting for an answer. */
  approvalId?: number;
  /** What "Always allow" would cover, for an approval. */
  always?: string | null;
  /** A timer just ran out: cheer, with what to do next. */
  celebrate?: Celebration;
};

const BUBBLE_MS = 12_000;
const MESSAGE_BUBBLE_MS = 16_000;
const WATCH_BUBBLE_MS = 24_000;
const QUIET_BUBBLE_MS = 9_000;
const CONTEXT_LINES = 3;
// Her figure (100px wide, 1.1 tall) plus the gap under her feet and above her head.
const BUDDY_HEIGHT = 6 + 110 + 2;
// Pixels the pointer may wobble during a click before it counts as a drag.
const DRAG_THRESHOLD = 8;
const CHAT_APPS = ["Teams", "Slack", "WhatsApp", "Discord"];

function mmss(ms: number) {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function clip(text: string, max = 220) {
  const t = text.replace(/https:\/\/\S+/g, "").replace(/\s+/g, " ").trim();
  return t.length > max ? t.slice(0, max - 1) + "…" : t;
}

/**
 * A chat message as a speech bubble. If a bubble from the same chat is still up,
 * it becomes the context, so a quick back-and-forth reads as a thread.
 */
function messageBubble(n: InboxItem, opts: { urgent: boolean; watched?: string | null; context?: InboxItem[]; more?: number }, prev: Bubble | null): Bubble {
  const sender = n.sender ?? n.title;
  const chatKey = `${n.source}\u001f${n.chat ?? n.title}`;
  const context =
    prev?.chatKey === chatKey
      ? [...(prev.context ?? []), { who: prev.sender ?? "", text: clip(prev.text, 90) }]
      : (opts.context ?? []).map((c) => ({ who: c.sender ?? c.title, text: clip(c.text ?? c.body, 90) }));
  return {
    kind: opts.urgent ? "alert" : opts.watched ? "team" : "message",
    title: opts.watched ? `👋 ${opts.watched}` : `${opts.urgent ? "🔴 " : "💬 "}${sender}`,
    meta: opts.watched ? `${sender} · ${n.source}` : [n.chat, n.source].filter(Boolean).join(" · "),
    context: context.slice(-CONTEXT_LINES),
    sender,
    chatKey,
    text: clip(n.text ?? n.body),
    more: opts.more,
    reply: n.source === "Teams" ? { id: n.id, sender, chat: n.chat, text: n.text ?? n.body } : undefined,
  };
}

export default function Companion() {
  const mood = useMood();
  const [bubble, setBubble] = useState<Bubble | null>(null);
  const [focus, setFocus] = useState<FocusStatus | null>(null);
  const [unseen, setUnseen] = useState(0);
  const [panelOpen, setPanelOpen] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [look, setLook] = useState({ x: 0, y: 0 });
  const buddyRef = useRef<HTMLDivElement>(null);
  const bubbleRef = useRef<Bubble | null>(null);
  /** Messages already shown, and whether they were shown as urgent. */
  const shown = useRef(new Map<number, boolean>());
  const [hint, setHint] = useState(() => {
    try {
      return !localStorage.getItem("fanta.hint-seen");
    } catch {
      return false;
    }
  });
  const bubbleTimer = useRef<number | undefined>(undefined);
  const shrinkTimer = useRef<number | undefined>(undefined);
  const pendingApprovals = useRef(new Set<number>());
  const lastAnnounced = useRef<number | null>(null);
  const persona = useRef<Persona | null>(null);
  const focusRef = useRef<FocusStatus | null>(null);
  const panelOpenRef = useRef(false);
  const press = useRef<{ x: number; y: number; dragging: boolean } | null>(null);
  const [voice, setVoice] = useState<"idle" | "listening" | "transcribing">("idle");
  const [speaking, setSpeaking] = useState(false);
  // A little hop when she celebrates.
  const [cheer, setCheer] = useState(false);
  // Where she stands inside her window. Her window grows for a bubble, and near a
  // screen edge it can't be centred on her; this keeps her drawn exactly where she was.
  const [layout, setLayout] = useState<CompanionLayout | null>(null);
  // Stealth mode: just an icon in the screen's top-right corner.
  const [stealth, setStealth] = useState(false);

  async function say(b: Bubble | null, ms = BUBBLE_MS) {
    clearTimeout(bubbleTimer.current);
    clearTimeout(shrinkTimer.current);
    bubbleRef.current = b;
    if (b) {
      // Grow the window first so the bubble has room.
      setLayout(await api.companionBubble(true));
      setBubble(b);
      if (ms > 0) bubbleTimer.current = window.setTimeout(() => say(null), ms);
    } else {
      setBubble(null);
      // Shrink a moment later: another bubble often follows straight away (the next
      // approval), and shrinking then growing again made her bounce.
      shrinkTimer.current = window.setTimeout(() => {
        if (!bubbleRef.current) api.companionBubble(false).then(setLayout);
      }, 350);
    }
  }

  /**
   * A message the moment it's captured, before the model has sorted it, so the
   * bubble shows up as fast as the desktop notification does.
   */
  function showIncoming(m: Incoming) {
    if (m.category === "ignore") return;
    const urgent = m.category === "urgent";
    const mode = persona.current?.notifications.bubbles ?? "messages";
    const focusing = focusRef.current?.active?.kind === "focus";
    const wanted = urgent || !!m.watched || (mode === "messages" && CHAT_APPS.includes(m.source));
    // With the panel open, the panel shows it instead (see Panel.tsx).
    if (mode === "off" || !wanted || panelOpenRef.current || pendingApprovals.current.size > 0) return;
    shown.current.set(m.id, urgent);
    const b = messageBubble(m, { urgent, watched: m.watched, context: m.context }, bubbleRef.current);
    if (focusing && !urgent) {
      // During focus: still shown, but quietly - no excited reaction, and it goes sooner.
      say({ ...b, meta: [b.meta, "Focus on"].filter(Boolean).join(" · ") }, QUIET_BUBBLE_MS);
      return;
    }
    emit(UI_EVENTS.newMessage, { kind: urgent ? "urgent" : m.watched ? "watched" : "message", text: m.text ?? m.body } satisfies NewMessage);
    say(b, m.watched ? WATCH_BUBBLE_MS : MESSAGE_BUBBLE_MS);
  }

  /**
   * Once messages are sorted: shows the ones that weren't shown on arrival (an
   * urgent one during focus), or that the model decided are urgent after all.
   */
  async function announceMessages() {
    const items = (await api.listNotifications()).slice(0, 15).reverse(); // oldest first
    if (lastAnnounced.current === null) {
      lastAnnounced.current = items.length ? items[items.length - 1].id : 0; // don't replay old ones at startup
      return;
    }
    const fresh: InboxItem[] = [];
    for (const n of items) {
      if (n.id <= lastAnnounced.current) continue;
      if (n.category === "pending") break; // wait until it's sorted, keep order
      lastAnnounced.current = n.id;
      fresh.push(n);
    }
    const mode = persona.current?.notifications.bubbles ?? "messages";
    const focusing = focusRef.current?.active?.kind === "focus";
    // Already shown, unless it has since turned out to be urgent.
    const alreadyShown = (n: InboxItem) => shown.current.has(n.id) && (shown.current.get(n.id) || n.category !== "urgent");
    const worth = fresh.filter(
      (n) =>
        !alreadyShown(n) &&
        (n.category === "urgent" || (mode === "messages" && !focusing && n.category === "fyi" && CHAT_APPS.includes(n.source))),
    );
    if (mode === "off" || worth.length === 0 || panelOpenRef.current || pendingApprovals.current.size > 0) return;
    const n = worth[worth.length - 1];
    const urgent = n.category === "urgent";
    worth.forEach((w) => shown.current.set(w.id, w.category === "urgent"));
    emit(UI_EVENTS.newMessage, { kind: urgent ? "urgent" : "message", text: n.text ?? n.body } satisfies NewMessage);
    say(messageBubble(n, { urgent, more: worth.length - 1 }, bubbleRef.current), MESSAGE_BUBBLE_MS);
  }

  useEffect(() => {
    api.persona().then((p) => (persona.current = p));
    const refreshFocus = () =>
      api.focusStatus().then((f) => {
        focusRef.current = f;
        setFocus(f);
      });
    const refreshInbox = async () => {
      setUnseen(await api.inboxUnseen());
      await announceMessages();
    };
    refreshFocus();
    refreshInbox();
    if (import.meta.env.DEV && location.search.includes("demoBubble")) {
      say(
        {
          kind: "team",
          title: "👋 webapp-team",
          meta: "Akilesh · Teams",
          context: [
            { who: "Ravi", text: "staging build is green now" },
            { who: "Nantha", text: "can someone review the login PR?" },
          ],
          sender: "Akilesh",
          text: "did you push the creator studio changes?",
          reply: { id: 2, sender: "Akilesh", chat: "Aarthi Selvakumari, +3", text: "did you push the creator studio changes?" },
        },
        0,
      );
    }

    // The first layout can be sent before this page has loaded, so ask too.
    const applyPrefs = () =>
      api.prefsGet().then((p) => {
        setStealth(p.stealth);
        // Bubble mode changes in Settings take effect right away.
        if (persona.current) persona.current.notifications.bubbles = p.bubbles;
      });
    applyPrefs();
    // The startup layout is sent before this page loads; ask for it (no bubble = no resize).
    api.companionBubble(false).then((l) => {
      setLayout(l);
      setStealth(l.stealth);
    });
    const subs = [
      // Also sent after a drag, when her window is re-fitted around her new spot.
      listen<CompanionLayout>("companion://layout", (e) => {
        setLayout(e.payload);
        setStealth(e.payload.stealth);
      }),
      listen("prefs://changed", applyPrefs),
      listen<boolean>("companion://mode", (e) => {
        setStealth(e.payload);
        say({ kind: "info", text: e.payload ? FANTA.stealthOn : FANTA.stealthOff }, 3500);
      }),
      listen("focus://changed", refreshFocus),
      listen("inbox://changed", refreshInbox),
      listen<Incoming>("inbox://new", (e) => showIncoming(e.payload)),
      listen<string>("chat://proactive", (e) =>
        say({ kind: e.payload.startsWith("⏰") || e.payload.startsWith("📅") ? "alert" : "info", text: clip(e.payload) }),
      ),
      listen<FocusFinished>("focus://finished", (e) => {
        setCheer(true);
        setTimeout(() => setCheer(false), 1600);
        // With the panel open, the panel celebrates instead; an approval keeps its bubble.
        if (panelOpenRef.current || pendingApprovals.current.size > 0) return;
        const c = celebration(e.payload);
        say({ kind: "celebrate", title: c.title, text: c.text, celebrate: c }, 18_000);
      }),
      // Back after a while away: a hello, unless they're focusing or busy with her.
      listen<number>("presence://back", (e) => {
        if (focusRef.current?.active?.kind === "focus" || panelOpenRef.current || pendingApprovals.current.size > 0) return;
        say({ kind: "info", title: welcomeBack(e.payload), text: FANTA.backLine() }, 9000);
      }),
      listen<ApprovalRequest>("approval://request", (e) => {
        pendingApprovals.current.add(e.payload.id);
        say(
          { kind: "alert", title: FANTA.approvalTitle(), text: clip(e.payload.text, 180), approvalId: e.payload.id, always: e.payload.always },
          0,
        );
      }),
      listen<{ id: number }>("approval://resolved", (e) => {
        pendingApprovals.current.delete(e.payload.id);
        if (pendingApprovals.current.size === 0) say(null);
      }),
      listen<"idle" | "listening" | "transcribing">("voice://state", (e) => setVoice(e.payload)),
      listen<boolean>("voice://speaking", (e) => setSpeaking(e.payload)),
      listen<string>("voice://heard", (e) => {
        if (!panelOpenRef.current) say({ kind: "info", title: "🎙️ You said", text: clip(e.payload) }, 0);
      }),
      // Spoken conversations happen with the chat closed, so show the answer here too.
      listen<string>("ui://voice-reply", (e) => {
        if (!panelOpenRef.current) say({ kind: "info", title: "Fanta", text: clip(e.payload, 260) }, 20_000);
      }),
      listen<string>("voice://error", (e) => {
        if (!panelOpenRef.current) say({ kind: "info", text: e.payload }, 4000);
      }),
      listen<boolean>("panel://visible", (e) => {
        panelOpenRef.current = e.payload;
        setPanelOpen(e.payload);
        if (e.payload) say(null);
      }),
    ];
    return () => {
      subs.forEach((p) => p.then((f) => f()));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The countdown chip ticks once a second, but only while a session runs.
  const sessionActive = !!focus?.active && !focus.active.paused_at;
  useEffect(() => {
    if (!sessionActive) return;
    setNow(Date.now());
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [sessionActive]);

  const focusing = focus?.active?.kind === "focus";
  const onBreak = !!focus?.active && !focusing;
  const paused = !!focus?.active?.paused_at;
  // A paused timer shows the time that was left when it was paused.
  const remaining = focus?.active
    ? parseTs(focus.active.ends_at).getTime() - (paused ? parseTs(focus.active.paused_at!).getTime() : now)
    : 0;

  function dismissHint() {
    if (!hint) return;
    setHint(false);
    try {
      localStorage.setItem("fanta.hint-seen", "1");
    } catch {
      /* private mode: the hint just shows again next time */
    }
  }

  // Her eyes follow the pointer while it's over her window.
  function lookAt(e: React.PointerEvent) {
    const r = buddyRef.current?.getBoundingClientRect();
    if (!r) return;
    const clamp = (v: number, m: number) => Math.max(-m, Math.min(m, v));
    const x = Math.round(clamp((e.clientX - (r.left + r.width / 2)) / 25, 3) * 2) / 2;
    const y = Math.round(clamp((e.clientY - (r.top + r.height * 0.48)) / 30, 2.5) * 2) / 2;
    if (x !== look.x || y !== look.y) setLook({ x, y });
  }

  // Press and release without moving = click (toggle chat); press and move = drag.
  function onPointerDown(e: React.PointerEvent) {
    if (e.button !== 0) return;
    // Keep getting the release even if the pointer slips off her before letting go.
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // not an active pointer (synthetic events); clicks still work without capture
    }
    press.current = { x: e.screenX, y: e.screenY, dragging: false };
  }
  function onPointerMove(e: React.PointerEvent) {
    const p = press.current;
    if (!p || p.dragging) return;
    // A press whose release we missed (e.g. eaten by a window drag) mustn't turn hovering into a drag.
    if (!(e.buttons & 1)) {
      press.current = null;
      return;
    }
    if (Math.hypot(e.screenX - p.x, e.screenY - p.y) > DRAG_THRESHOLD) {
      p.dragging = true;
      api.companionDrag();
    }
  }
  function onPointerUp() {
    const p = press.current;
    press.current = null;
    if (p && !p.dragging) {
      dismissHint();
      api.togglePanel();
    }
  }

  /** Answers an approval and closes its bubble at once; the next one, if any, replaces it. */
  function answer(id: number, approved: boolean, remember = false) {
    pendingApprovals.current.delete(id);
    if (bubbleRef.current?.approvalId === id) say(null);
    api.answerApproval(id, approved, remember);
  }

  // Right-click = talk (or stop her talking).
  function onContextMenu(e: React.MouseEvent) {
    e.preventDefault();
    dismissHint();
    if (speaking) api.voiceStop();
    else
      api.voiceListen().catch(() => {
        // Voice isn't set up yet: open the chat, where the mic button offers the download.
        api.togglePanel();
      });
  }

  // Session progress for the ring around the stealth icon.
  const sessionProgress = focus?.active
    ? Math.min(1, Math.max(0, 1 - remaining / (Math.max(1, focus.active.planned_minutes) * 60_000)))
    : 0;

  // Her feet: from the backend once it has placed her window, else the bottom centre.
  const stageStyle: React.CSSProperties = layout ? { left: layout.x, top: layout.y } : { left: "50%", top: "100%" };
  const below = !!layout?.below;
  const speechStyle: React.CSSProperties & Record<`--${string}`, string> = stealth
    ? { "--tail-dx": "0px" }
    : {
        // Above her: its bottom clears her head (her figure is ~145px tall, plus the gap under her feet).
        ...(below ? { top: (layout?.y ?? 0) + 8 } : { bottom: `calc(100% - ${layout ? `${layout.y}px` : "100%"} + ${BUDDY_HEIGHT}px)` }),
        "--tail-dx": `${layout?.dx ?? 0}px`,
      };

  return (
    <div
      className={`companion ${stealth ? "stealth" : ""}`}
      // Stealth places things from the window's real width: right after a resize the
      // page can still be laid out at the old size, and "right: 0" would be off screen.
      style={stealth && layout ? ({ "--win-w": `${layout.x}px` } as React.CSSProperties) : undefined}
      onPointerMove={stealth ? undefined : lookAt}
      onPointerLeave={() => setLook({ x: 0, y: 0 })}
    >
      {bubble && (
        <div className={`speech ${bubble.kind} ${below || stealth ? "below" : ""} ${stealth ? "peek" : ""}`} style={speechStyle} onClick={() => api.togglePanel()}>
          <button
            className="speech-close"
            aria-label="Dismiss"
            onClick={(e) => {
              e.stopPropagation();
              say(null);
            }}
          >
            ×
          </button>
          {bubble.celebrate && (
            <>
              <Twinkles count={7} />
              <Burst count={14} spread={80} big />
              <div className={`speech-kaomoji tone-${bubble.celebrate.tone}`}>{bubble.celebrate.kaomoji}</div>
            </>
          )}
          {bubble.title && <div className="speech-title">{bubble.title}</div>}
          {bubble.meta && <div className="speech-meta">{bubble.meta}</div>}
          {!!bubble.context?.length && (
            <div className="speech-thread">
              {bubble.context.map((c, i) => (
                <div key={i} className="thread-line">
                  <b>{c.who}</b> {c.text}
                </div>
              ))}
            </div>
          )}
          <div className="speech-text">
            {!!bubble.context?.length && bubble.sender && <b className="speech-sender">{bubble.sender} </b>}
            {bubble.text}
          </div>
          {!!bubble.more && <div className="speech-more">+{bubble.more} more · open chat</div>}
          {bubble.celebrate && (bubble.celebrate.primary || bubble.celebrate.secondary) && (
            <div className="speech-actions" onClick={(e) => e.stopPropagation()}>
              {bubble.celebrate.primary && (
                <button
                  className="speech-btn primary"
                  onClick={() => {
                    bubble.celebrate!.primary!.run();
                    say(null);
                  }}
                >
                  {bubble.celebrate.primary.label}
                </button>
              )}
              {bubble.celebrate.secondary && (
                <button
                  className="speech-btn"
                  onClick={() => {
                    bubble.celebrate!.secondary!.run();
                    say(null);
                  }}
                >
                  {bubble.celebrate.secondary.label}
                </button>
              )}
            </div>
          )}
          {(bubble.reply || bubble.approvalId) && (
            <div className="speech-actions" onClick={(e) => e.stopPropagation()}>
              {bubble.reply && (
                <button
                  className="speech-btn primary"
                  onClick={async () => {
                    say(null);
                    await emit("ui://reply-to", bubble.reply);
                    if (!panelOpenRef.current) api.togglePanel();
                  }}
                >
                  ↩ Reply
                </button>
              )}
              {bubble.approvalId && (
                <>
                  <button className="speech-btn primary" onClick={() => answer(bubble.approvalId!, true)}>
                    Allow
                  </button>
                  {bubble.always && (
                    <button className="speech-btn" title={`Don't ask again for ${bubble.always}`} onClick={() => answer(bubble.approvalId!, true, true)}>
                      Always
                    </button>
                  )}
                  <button className="speech-btn" onClick={() => answer(bubble.approvalId!, false)}>
                    Not now
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      )}

      {stealth ? (
        <button
          className={`stealth-icon ${panelOpen ? "open" : ""} ${focusing ? "focusing" : onBreak ? "break" : ""} ${cheer ? "cheer" : ""}`}
          onClick={() => api.togglePanel()}
          onContextMenu={onContextMenu}
          title={`${persona.current?.name ?? "Fanta"}: click to open · right-click to talk`}
          aria-label="Open Fanta"
        >
          {(focusing || onBreak) && (
            <svg className="stealth-ring" viewBox="0 0 56 56" aria-hidden>
              <circle cx="28" cy="28" r="25.5" className="track" />
              <circle cx="28" cy="28" r="25.5" className="arc" strokeDasharray={160.2} strokeDashoffset={160.2 * (1 - sessionProgress)} transform="rotate(-90 28 28)" />
            </svg>
          )}
          <span className="stealth-face">
            <Character mood={mood} size={44} face still />
          </span>
          {unseen > 0 && <span className="stealth-badge">{unseen > 9 ? "9+" : unseen}</span>}
          {voice !== "idle" && <span className={`stealth-mic ${voice}`} />}
        </button>
      ) : (
      <div className="stage" style={stageStyle}>
      <div
        ref={buddyRef}
        className={`buddy ${panelOpen ? "open" : ""} ${cheer ? "cheer" : ""}`}
        onPointerEnter={() => emit(UI_EVENTS.hover)}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => (press.current = null)}
        onContextMenu={onContextMenu}
        title="Click to chat · right-click to talk · drag to move"
      >
        <div className="halo" />
        <Character mood={mood} size={100} look={look} />
        {unseen > 0 && <span className="badge">{unseen > 9 ? "9+" : unseen}</span>}
        {(focusing || onBreak) && (
          <span className={`timer ${onBreak ? "break" : ""}`}>
            {paused ? "⏸" : onBreak ? "☕" : "🎧"} {mmss(remaining)}
          </span>
        )}
        {voice !== "idle" && <span className={`mic-badge ${voice}`}>🎙️</span>}
        {hint && !bubble && <span className="hint">Click me!</span>}
      </div>
      </div>
      )}
    </div>
  );
}
