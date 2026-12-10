import { describe, expect, it } from "vitest";
import { celebration } from "./celebrate";
import { greeting, welcomeBack } from "./fanta";

const at = (h: number) => new Date(2026, 11, 10, h, 30);

describe("Fanta's lines", () => {
  it("greets for the time of day", () => {
    for (let i = 0; i < 20; i++) {
      expect(greeting(at(8))).toMatch(/morning|Ohayo|Morning/i);
      expect(greeting(at(14))).toMatch(/afternoon|Hey hey|Afternoon/i);
      expect(greeting(at(19))).toMatch(/evening|Hi again|Evening/i);
      expect(greeting(at(2))).toMatch(/up|owl|late/i);
    }
  });

  it("says how long you were away, in hours once it's long", () => {
    for (let i = 0; i < 20; i++) {
      expect(welcomeBack(45)).toContain("45 minutes");
      expect(welcomeBack(180)).toContain("3 hours");
    }
  });
});

describe("celebration", () => {
  const done = { kind: "focus" as const, goal: 8, next: "short_break" as const, next_minutes: 5, auto_started: false };

  it("makes the first pomodoro of the day its own moment", () => {
    expect(celebration({ ...done, today: 1 }).title).toBe("First pomodoro of the day!");
  });

  it("celebrates the daily goal, and a normal one in between", () => {
    expect(celebration({ ...done, today: 8 }).tone).toBe("goal");
    expect(celebration({ ...done, today: 4 }).title).toBe("Yatta! Pomodoro complete!");
  });

  it("offers to start the break unless it started on its own", () => {
    expect(celebration({ ...done, today: 3 }).primary?.label).toBe("Start break");
    expect(celebration({ ...done, today: 3, auto_started: true }).primary).toBeUndefined();
  });
});
