import { describe, expect, it } from "vitest";
import { balance, cumulative, doneBy, fmtDelta, fmtMinutes, hourLabel, hourRange, todayBlocks } from "./focusMath";

const hours = (pairs: [number, number][]) => {
  const a = new Array(24).fill(0);
  pairs.forEach(([h, m]) => (a[h] = m));
  return a;
};

describe("focus maths", () => {
  it("adds minutes up over the day", () => {
    const m = hours([[9, 25], [10, 30]]);
    expect(cumulative(m)[9]).toBe(25);
    expect(cumulative(m)[23]).toBe(55);
    expect(doneBy(m, 10)).toBe(25);
    expect(doneBy(m, 10.5)).toBe(40);
    expect(doneBy(m, 24)).toBe(55);
  });

  it("formats minutes and differences", () => {
    expect(fmtMinutes(45)).toBe("45m");
    expect(fmtMinutes(125)).toBe("2h 5m");
    expect(fmtMinutes(120)).toBe("2h");
    expect(fmtDelta(20)).toBe("+20m");
    expect(fmtDelta(-73)).toBe("−1h 13m");
    expect(fmtDelta(0.4)).toBe("same");
    expect(hourLabel(0)).toBe("12 am");
    expect(hourLabel(13)).toBe("1 pm");
  });

  it("judges the focus/break balance", () => {
    expect(balance(0, 0).tone).toBe("idle");
    expect(balance(125, 25).tone).toBe("good");
    expect(balance(125, 25).verdict).toContain("every 5");
    expect(balance(150, 5).tone).toBe("warn"); // hardly any rest after 6 pomodoros
    expect(balance(50, 40).tone).toBe("warn"); // breaks running long
    expect(balance(100, 25).focusShare).toBeCloseTo(0.8);
  });

  it("shows the hours with activity, from 8 am at the latest, to just after now", () => {
    expect(hourRange([hours([[9, 25]])], 11.5)).toEqual([8, 18]);
    expect(hourRange([hours([[6, 25], [21, 10]])], 10)).toEqual([6, 22]);
    expect(hourRange([hours([])], 20.2)).toEqual([8, 21]);
  });

  it("lays out today's sessions, the running one up to now", () => {
    const now = new Date();
    now.setHours(11, 0, 0, 0);
    const d = (h: number, m = 0) => {
      const x = new Date(now);
      x.setHours(h, m, 0, 0);
      const p = (n: number) => String(n).padStart(2, "0");
      return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())} ${p(x.getHours())}:${p(x.getMinutes())}:00`;
    };
    const history = [
      { id: 2, kind: "short_break" as const, task_title: null, started_at: d(9, 25), ended_at: d(9, 30), planned_minutes: 5, actual_minutes: 5, completed: true },
      { id: 1, kind: "focus" as const, task_title: "Report", started_at: d(9), ended_at: d(9, 25), planned_minutes: 25, actual_minutes: 25, completed: true },
    ];
    const active = { id: 3, kind: "focus" as const, task_id: null, started_at: d(10, 30), ends_at: d(10, 55), planned_minutes: 25, paused_at: null };
    const b = todayBlocks(history, active, null, now);
    expect(b.map((x) => [x.kind, x.title, x.start, x.live])).toEqual([
      ["focus", "Report", 9, false],
      ["short_break", "Short break", 9 + 25 / 60, false],
      ["focus", "Focus", 10.5, true],
    ]);
    expect(b[2].end).toBe(11);
  });
});
