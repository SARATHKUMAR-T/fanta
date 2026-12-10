import { useEffect, useState, useSyncExternalStore } from "react";
import { listen } from "@tauri-apps/api/event";
import { api, FocusStatus, parseTs } from "../api";
import { PauseIcon, PlayIcon } from "../ui/Icons";
import { Sparkle } from "../ui/kawaii";

const NOTE_EVENT = "fanta:focus-note";
/** Asks the panel to show the Focus tab. */
export const OPEN_FOCUS_EVENT = "fanta:open-focus";

/** Starts focus and surfaces "shortened for a meeting" notes or refusals as a toast. */
export async function startFocus(minutes?: number, taskId?: number) {
  let note: string | null;
  try {
    note = await api.startFocus(minutes, taskId);
  } catch (e) {
    note = String(e);
  }
  if (note) window.dispatchEvent(new CustomEvent(NOTE_EVENT, { detail: note }));
}

/** The latest focus note, cleared after a few seconds. */
export function useFocusNote() {
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    let timer: number | undefined;
    const onNote = (e: Event) => {
      setNote((e as CustomEvent<string>).detail);
      clearTimeout(timer);
      timer = window.setTimeout(() => setNote(null), 7000);
    };
    window.addEventListener(NOTE_EVENT, onNote);
    return () => {
      window.removeEventListener(NOTE_EVENT, onNote);
      clearTimeout(timer);
    };
  }, []);
  return note;
}

// One shared focus store for the whole panel: a single backend listener and a
// single 1s clock, which only runs while a session is going and the panel is on
// screen (it stays mounted while hidden).
type FocusSnapshot = { status: FocusStatus | null; now: number };
let snap: FocusSnapshot = { status: null, now: Date.now() };
const subscribers = new Set<() => void>();
let started = false;
let panelShown = true;
let clock: number | undefined;

function publish(next: Partial<FocusSnapshot>) {
  snap = { ...snap, ...next };
  subscribers.forEach((f) => f());
}

function syncClock() {
  const running = !!snap.status?.active && !snap.status.active.paused_at;
  const want = running && panelShown && subscribers.size > 0;
  if (want && clock === undefined) clock = window.setInterval(() => publish({ now: Date.now() }), 1000);
  if (!want && clock !== undefined) {
    clearInterval(clock);
    clock = undefined;
  }
}

function startStore() {
  if (started) return;
  started = true;
  const refresh = () =>
    api.focusStatus().then((status) => {
      publish({ status, now: Date.now() });
      syncClock();
    });
  refresh();
  listen("focus://changed", refresh);
  listen<boolean>("panel://visible", (e) => {
    panelShown = e.payload;
    if (panelShown) publish({ now: Date.now() });
    syncClock();
  });
}

function subscribe(f: () => void) {
  startStore();
  subscribers.add(f);
  syncClock();
  return () => {
    subscribers.delete(f);
    syncClock();
  };
}

export function useFocusStatus() {
  const { status, now } = useSyncExternalStore(subscribe, () => snap);
  const s = status?.active;
  // Paused: freeze at the moment it was paused.
  const at = s?.paused_at ? parseTs(s.paused_at).getTime() : now;
  const remaining = s ? Math.max(0, parseTs(s.ends_at).getTime() - at) : 0;
  const total = s ? Math.max(1, s.planned_minutes) * 60_000 : 1;
  const progress = s ? Math.min(1, Math.max(0, 1 - remaining / total)) : 0;
  return { status, remaining, progress };
}

export function mmss(ms: number) {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** Header control: "Focus 25" when idle, a countdown ring with stop when running. */
export function FocusPill() {
  const { status, remaining, progress } = useFocusStatus();
  if (!status) return null;
  const s = status.active;
  if (!s) {
    return (
      <button className="focus-pill" onClick={() => startFocus()} title={`Start a ${status.focus_minutes}-minute focus block`}>
        <PlayIcon size={13} /> Focus
      </button>
    );
  }
  const r = 9;
  const c = 2 * Math.PI * r;
  return (
    <button
      className={`focus-pill running ${s.kind === "focus" ? "focus" : "break"} ${s.paused_at ? "paused" : ""}`}
      onClick={() => window.dispatchEvent(new CustomEvent(OPEN_FOCUS_EVENT))}
      title="Open the Focus tab"
    >
      <svg width="22" height="22" viewBox="0 0 22 22" className="ring">
        <circle cx="11" cy="11" r={r} className="ring-bg" />
        <circle cx="11" cy="11" r={r} className="ring-fg" strokeDasharray={c} strokeDashoffset={c * progress} />
      </svg>
      <span className="pill-time">{mmss(remaining)}</span>
      {s.paused_at ? <PauseIcon size={12} /> : <Sparkle size={9} tone={s.kind === "focus" ? "pink" : "gold"} className="kw-twinkle-inline" />}
    </button>
  );
}
