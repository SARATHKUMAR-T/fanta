// What Fanta says when a timer runs out: a kaomoji, a line of cheer, and the one
// button you most likely want next. Shared by her speech bubble and the panel.
import { api, FocusFinished } from "../api";
import type { Mood } from "../companion/Character";
import { startFocus } from "../panel/focus";

export type Celebration = {
  /** "done" for a finished pomodoro, "goal" when it hits the daily goal, "back" when a break ends. */
  tone: "done" | "goal" | "back";
  kaomoji: string;
  title: string;
  text: string;
  mood: Mood;
  primary?: { label: string; run: () => unknown };
  secondary?: { label: string; run: () => unknown };
};

const CHEERS = ["٩(ˊᗜˋ*)و", "ヽ(>∀<☆)ノ", "(๑˃ᴗ˂)ﻭ", "(ﾉ´ヮ`)ﾉ*: ･ﾟ", "o(≧▽≦)o"];
const PRAISE = ["Great focus!", "You crushed it!", "Sugoi, so focused!", "Look at you go!", "That was a good one!"];

const pick = <T,>(list: T[], seed: number) => list[Math.abs(seed) % list.length];

export function celebration(f: FocusFinished): Celebration {
  if (f.kind !== "focus") {
    return {
      tone: "back",
      kaomoji: "(ง •̀_•́)ง",
      title: "Break's over!",
      text: f.auto_started ? `Next ${f.next_minutes}-minute pomodoro has started. Ganbatte!` : `Ready for another ${f.next_minutes} minutes? Let's go!`,
      mood: "excited",
      primary: f.auto_started ? undefined : { label: "Start focus", run: () => startFocus() },
      secondary: f.auto_started ? { label: "Pause", run: () => api.pauseFocus() } : { label: "Later", run: () => {} },
    };
  }
  const breakName = f.next === "long_break" ? "long break" : "break";
  const after = f.auto_started
    ? `Your ${f.next_minutes}-minute ${breakName} has started. Stretch and grab some water!`
    : `Take a ${f.next_minutes}-minute ${breakName}? You've earned it.`;
  if (f.goal > 0 && f.today === f.goal) {
    return {
      tone: "goal",
      kaomoji: "(ﾉ◕ヮ◕)ﾉ*:・ﾟ✧",
      title: "Daily goal reached!",
      text: `${f.today} of ${f.goal} pomodoros today. You're amazing! ${after}`,
      mood: "proud",
      primary: f.auto_started ? undefined : { label: `Start ${breakName}`, run: () => api.startBreak(f.next === "long_break") },
      secondary: f.auto_started ? { label: "Skip break", run: () => api.skipFocus() } : { label: "Not now", run: () => {} },
    };
  }
  if (f.today === 1) {
    return {
      tone: "done",
      kaomoji: "(ง •̀_•́)ง",
      title: "First pomodoro of the day!",
      text: `And so it begins~ The first one is always the hardest. ${after}`,
      mood: "excited",
      primary: f.auto_started ? undefined : { label: `Start ${breakName}`, run: () => api.startBreak(f.next === "long_break") },
      secondary: f.auto_started ? { label: "Skip break", run: () => api.skipFocus() } : { label: "Not now", run: () => {} },
    };
  }
  return {
    tone: "done",
    kaomoji: pick(CHEERS, f.today),
    title: `Yatta! Pomodoro complete!`,
    text: `${pick(PRAISE, f.today + 2)} That's ${f.today}${f.goal ? ` of ${f.goal}` : ""} today. ${after}`,
    mood: "excited",
    primary: f.auto_started ? undefined : { label: `Start ${breakName}`, run: () => api.startBreak(f.next === "long_break") },
    secondary: f.auto_started ? { label: "Skip break", run: () => api.skipFocus() } : { label: "Not now", run: () => {} },
  };
}
