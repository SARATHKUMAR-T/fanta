// Fanta's voice: every line she says in the interface lives here, so the whole
// app sounds like one cheerful, slightly dramatic anime companion, not like
// software. Lines with variants pick one at random, so she doesn't repeat herself.

const pick = <T,>(lines: T[]) => lines[Math.floor(Math.random() * lines.length)];

/** Time-of-day greeting for the start of a chat. */
export function greeting(now = new Date()) {
  const h = now.getHours();
  if (h < 5) return pick([`Still up? ( ˘ω˘ )`, `Night owl mode, huh?`, `It's late… I'll keep you company.`]);
  if (h < 12) return pick([`Ohayo! ☀`, `Good morning! ٩(ˊᗜˋ*)و`, `Morning! Ready when you are.`]);
  if (h < 17) return pick([`Good afternoon!`, `Hey hey! (｡•̀ᴗ-)✧`, `Afternoon! What's next?`]);
  if (h < 22) return pick([`Good evening!`, `Evening~ How did today go?`, `Hi again! ( ´ ▽ \` )`]);
  return pick([`Winding down?`, `Hi! Don't stay up too late, ne?`]);
}

/** One line under the greeting. */
export function intro(name: string) {
  return pick([
    `I'm ${name}. I keep your tasks, focus and messages in check. What should we start with?`,
    `${name} here! Tell me what's on your plate and I'll help you sort it out.`,
    `${name}, at your service. Plan, remind, focus, learn: just ask!`,
  ]);
}

/** Coming back after a while away. */
export function welcomeBack(minutesAway: number) {
  const away = minutesAway >= 120 ? `${Math.round(minutesAway / 60)} hours` : `${minutesAway} minutes`;
  return pick([
    `Okaeri! You were gone ${away}. (ﾉ◕ヮ◕)ﾉ`,
    `Welcome back! I kept your spot warm for ${away}.`,
    `There you are! ${away} away… I was starting to wonder. (｡•́︿•̀｡)`,
  ]);
}

export const FANTA = {
  approvalTitle: () => pick(["Can I go ahead?", "May I?", "Quick check before I do this:"]),
  deletesAsk: "Deleting or overwriting things always waits for your OK. Better safe! (｀・ω・´)",
  error: (detail: string) => `${pick(["Oops", "Ah, that didn't work", "Hmm, something went wrong"])} (｡•́︿•̀｡) ${detail}`,
  thinking: () => pick(["Thinking…", "Hmm, let me see…", "On it!"]),
  emptyTasks: () => pick(["All clear! Nothing on your list. ✧", "No tasks! Enjoy it while it lasts~"]),
  emptyTasksHint: "Add one here, or just tell me in chat: “remind me at 4 to send the report”.",
  emptyInbox: () => pick(["Quiet in here. Zzz…", "Nothing new! Your notifications land here, sorted."]),
  emptyInboxHint: "Messages from Teams, Slack, mail and other apps show up here, sorted by what needs you.",
  noMeetings: () => pick(["No meetings. A whole day to yourself!", "Free as a bird today."]),
  focusIdle: () => pick(["Ready when you are!", "One pomodoro? I'll keep watch."]),
  stealthOn: "Shh… I'll wait up here in the corner. ( ˘ω˘ )",
  stealthOff: "I'm back! (ﾉ◕ヮ◕)ﾉ",
  grantsEmpty: "Nothing yet. When I ask for something, choose “Always allow” and it shows up here.",
  saved: () => pick(["Saved! ✧", "Got it!", "Done~"]),
  backLine: () => pick(["Want to pick up where you left off?", "Shall we do one focus block?", "Nothing urgent came in. I checked!"]),
};
