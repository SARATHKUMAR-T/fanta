// Pure helpers behind the Focus tab's charts: how far along the day you are
// compared with yesterday and a usual day, the focus/break balance, and the
// blocks on today's timeline. Kept free of React so they can be tested.
import { FocusSession, FocusStats, parseTs } from "../api";

/** Minutes done by the end of each hour: out[h] = sum of minutes[0..=h]. */
export function cumulative(minutes: number[]): number[] {
  let sum = 0;
  return minutes.map((m) => (sum += m));
}

/** Minutes done by `hour` (fractional, e.g. 14.5 = 2:30 pm), assuming each hour's minutes are spread evenly. */
export function doneBy(minutes: number[], hour: number): number {
  const h = Math.max(0, Math.min(24, hour));
  const whole = Math.floor(h);
  let sum = 0;
  for (let i = 0; i < whole && i < minutes.length; i++) sum += minutes[i];
  if (whole < minutes.length) sum += minutes[whole] * (h - whole);
  return sum;
}

/** "2h 5m", "45m", "0m". */
export function fmtMinutes(m: number): string {
  const r = Math.round(m);
  if (r < 60) return `${r}m`;
  return `${Math.floor(r / 60)}h${r % 60 ? ` ${r % 60}m` : ""}`;
}

/** "+20m", "−1h 5m", or "same" for a difference under a minute. */
export function fmtDelta(m: number): string {
  if (Math.abs(m) < 1) return "same";
  return `${m > 0 ? "+" : "−"}${fmtMinutes(Math.abs(m))}`;
}

export type Balance = { focusShare: number; verdict: string; tone: "good" | "warn" | "idle" };

/**
 * How focus and breaks are balanced. A pomodoro rhythm is about 1 minute of
 * break per 5 of focus; much less after a long stretch means it's time to rest.
 */
export function balance(focus: number, breaks: number, focusMinutesPerBlock = 25): Balance {
  const total = focus + breaks;
  if (focus < 1) return { focusShare: total ? 0 : 0.5, verdict: "No focus yet today. One pomodoro is a great start.", tone: "idle" };
  const share = focus / total;
  const ratio = breaks / focus;
  if (ratio < 0.08 && focus >= focusMinutesPerBlock * 3) return { focusShare: share, verdict: "Lots of focus, very few breaks. A short walk would help.", tone: "warn" };
  if (ratio > 0.6) return { focusShare: share, verdict: "Breaks are running long. Ready for another pomodoro?", tone: "warn" };
  return { focusShare: share, verdict: `Nice rhythm: about 1 min of break for every ${Math.max(1, Math.round(1 / Math.max(ratio, 0.01)))} of focus.`, tone: "good" };
}

/** The hours worth showing: from the first activity (no later than 8:00) to just after now or the last activity. */
export function hourRange(series: number[][], nowHour: number): [number, number] {
  let first = 24;
  let last = -1;
  for (const s of series)
    s.forEach((m, h) => {
      if (m > 0.05) {
        first = Math.min(first, h);
        last = Math.max(last, h);
      }
    });
  const start = Math.min(8, first === 24 ? 8 : first);
  const end = Math.min(24, Math.max(18, Math.floor(nowHour) + 1, last + 1));
  return [start, end];
}

export type Block = { kind: FocusSession["kind"]; start: number; end: number; title: string; done: boolean; live: boolean };

/** Hours since midnight, fractional. */
export const hourOf = (d: Date) => d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600;

/** Today's sessions as blocks on a 0-24 hour axis, the running one up to now. */
export function todayBlocks(history: FocusStats["history"], active: FocusSession | null, taskTitle: string | null, now: Date): Block[] {
  const today = now.toDateString();
  const blocks: Block[] = history
    .filter((h) => h.ended_at && parseTs(h.started_at).toDateString() === today)
    .map((h) => ({
      kind: h.kind,
      start: hourOf(parseTs(h.started_at)),
      end: hourOf(parseTs(h.ended_at!)),
      title: h.kind === "focus" ? h.task_title ?? "Focus" : h.kind === "long_break" ? "Long break" : "Short break",
      done: h.completed,
      live: false,
    }));
  if (active && parseTs(active.started_at).toDateString() === today) {
    const end = active.paused_at ? parseTs(active.paused_at) : now;
    blocks.push({
      kind: active.kind,
      start: hourOf(parseTs(active.started_at)),
      end: Math.max(hourOf(parseTs(active.started_at)) + 0.01, hourOf(end)),
      title: active.kind === "focus" ? taskTitle ?? "Focus" : active.kind === "long_break" ? "Long break" : "Short break",
      done: false,
      live: true,
    });
  }
  return blocks.sort((a, b) => a.start - b.start);
}

/** "9 am", "12 pm", "6 pm". */
export function hourLabel(h: number): string {
  const hh = ((Math.round(h) % 24) + 24) % 24;
  const n = hh % 12 === 0 ? 12 : hh % 12;
  return `${n} ${hh < 12 ? "am" : "pm"}`;
}
