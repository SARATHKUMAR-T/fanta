// Dev-only: fakes the Tauri backend so the UI can be rendered in a plain browser
// (http://localhost:1420/?view=panel&mock=1). Never loaded in the app.
const ts = (minsFromNow: number) => {
  const d = new Date(Date.now() + minsFromNow * 60_000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:00`;
};
const params = new URLSearchParams(location.search);
const empty = params.has("empty");
const focusing = params.has("focus") || params.has("brk");

const data: Record<string, (args: any) => unknown> = {
  brain_models: () => ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-fable-5-1"],
  panel_expanded: () => params.has("expanded"),
  browser_mode: () => ({ installed: true, uses_my_chrome: true, has_token: false }),
  prefs_get: () => ({ stealth: params.has("stealth"), bubbles: "messages", name: "Fanta", tone: "cheerful", version: "0.2.0" }),
  grants_list: () => [
    { kind: "site", key: "netflix.com", label: "netflix.com", created: ts(-200) },
    { kind: "app", key: "firefox", label: "Firefox", created: ts(-900) },
  ],
  companion_bubble: () => (params.has("stealth") ? { x: params.has("peek") ? 340 : 56, y: 0, dx: 0, below: true, stealth: true } : { x: 85, y: 200, dx: 0, below: false, stealth: false }),
  app_clis: () => [],
  get_persona: () => ({ name: "Fanta", tagline: "your calm focus coach", model: "qwen3:4b-instruct", notifications: { bubbles: "messages" } }),
  brain_status: () => ({
    provider: params.get("provider") ?? "anthropic",
    model: "claude-opus-5-5",
    background: false,
    keys: { anthropic: true, openai: false, gemini: false, custom: false },
    models: { anthropic: "claude-opus-5-5", openai: "", gemini: "", custom: params.get("provider") === "custom" ? "qwen2.5-7b-instruct" : "" },
    local_model: "qwen3:4b-instruct",
    custom_url: params.get("provider") === "custom" ? "http://localhost:1234/v1" : "",
  }),
  get_history: () =>
    empty
      ? []
      : [
          { role: "assistant", content: "Good afternoon! ☀️ You've got the design review at 4 and two tasks open. Want to knock out the Q4 report first?" },
          { role: "user", content: "yes, remind me at 3:45 to prep for the review" },
          { role: "assistant", content: "Done - I'll nudge you at 15:45. Want a 25-minute focus block on the report until then?" },
          { role: "user", content: "let's do it" },
          {
            role: "assistant",
            content:
              "Started a **25-minute** focus block on *Finish Q4 budget report*. Here's the plan:\n\n1. Pull the actuals from `finance/q4.xlsx`\n2. Compare against forecast\n   - flag anything over **10%**\n3. Draft the summary\n\n| Item | Budget | Actual |\n|---|---|---|\n| Cloud | $12k | $13.4k |\n| Travel | $4k | $2.1k |\n\n> Tip: notifications are held until the block ends.",
          },
          { role: "user", content: "thanks" },
          { role: "assistant", content: "📅 Quick sync with Ravi in 5 min. Join: https://teams.microsoft.com/l/meetup-join/abc" },
        ],
  list_tasks: () => [
    { id: 1, title: "Finish Q4 budget report", done: false, due_at: ts(120), remind_at: null, created_at: ts(-300) },
    { id: 2, title: "Prep for design review", done: false, due_at: null, remind_at: ts(40), created_at: ts(-200) },
    { id: 3, title: "Review PR #42", done: true, due_at: null, remind_at: null, created_at: ts(-500) },
  ],
  focus_status: () => ({
    active: focusing ? { id: 1, kind: params.has("brk") ? "short_break" : "focus", task_id: 1, started_at: ts(-7), ends_at: ts(18), planned_minutes: 25, paused_at: null } : null,
    task_title: focusing ? "Finish Q4 budget report" : null,
    blocks_today: 5,
    focus_minutes: 25,
    break_minutes: 5,
    config: { focus_minutes: 25, short_break_minutes: 5, long_break_minutes: 15, long_break_every: 4, daily_goal: 8, auto_start_breaks: true, auto_start_focus: false },
    cycle_done: 1,
    next_break: "short_break",
  }),
  focus_stats: () => {
    const today = new Date();
    const monday = new Date(today);
    monday.setDate(today.getDate() - ((today.getDay() + 6) % 7));
    const counts = [6, 8, 4, 5, 0, 0, 0];
    const week = counts.map((n, i) => {
      const d = new Date(monday);
      d.setDate(monday.getDate() + i);
      const iso = d.toISOString().slice(0, 10);
      return { date: iso, label: d.toLocaleDateString("en", { weekday: "short" }), pomodoros: n, minutes: n * 25, is_today: d.toDateString() === today.toDateString() };
    });
    const hist = (offset: number, kind: string, task: string | null, start: number, mins: number, done = true) => ({
      id: offset * 100 + start, kind, task_title: task, started_at: ts(-offset * 1440 - start), ended_at: ts(-offset * 1440 - start + mins), planned_minutes: 25, actual_minutes: mins, completed: done,
    });
    // 14 days of focus/break minutes, and hour-by-hour minutes for today, yesterday and a usual day.
    const fm = [150, 175, 0, 0, 120, 200, 160, 140, 190, 95, 0, 0, 210, 137];
    const days = fm.map((f, i) => {
      const d = new Date(today);
      d.setDate(today.getDate() - (13 - i));
      return { date: d.toISOString().slice(0, 10), label: d.toLocaleDateString("en", { weekday: "short" }), pomodoros: Math.round(f / 25), focus_minutes: f, break_minutes: Math.round(f * 0.22), is_today: i === 13 };
    });
    const at = (pairs: [number, number][]) => { const a = new Array(24).fill(0); pairs.forEach(([h, m]) => (a[h] = m)); return a; };
    const nowH = today.getHours();
    const todayFocus = at([[9, 25], [10, 37], [11, 25], [12, 0], [13, 25], [14, 25]].filter(([h]) => h <= nowH) as [number, number][]);
    return {
      days,
      yesterday: { pomodoros: 8, focus_minutes: 210, break_minutes: 46 },
      hours: {
        today_focus: todayFocus,
        today_break: at([[9, 5], [10, 5], [11, 15], [13, 5]]),
        yesterday_focus: at([[8, 20], [9, 45], [10, 50], [11, 25], [14, 30], [15, 40]]),
        usual_focus: at([[9, 20], [10, 35], [11, 30], [12, 5], [14, 25], [15, 30], [16, 20], [17, 10]]),
        usual_days: 5,
      },
      today: { pomodoros: 5, focus_minutes: 137, break_minutes: 30, interrupted: 1, goal: 8 },
      week, week_pomodoros: 23, week_minutes: 575, streak: 6, best_streak: 11,
      last30: { pomodoros: 96, focus_minutes: 2460, completion_rate: 0.91, active_days: 18, avg_per_active_day: 5.3 },
      by_task: [
        { title: "Finish Q4 budget report", pomodoros: 21, minutes: 540 },
        { title: "Creator studio refactor", pomodoros: 17, minutes: 430 },
        { title: "No task", pomodoros: 12, minutes: 300 },
        { title: "Review PRs", pomodoros: 6, minutes: 150 },
      ],
      by_hour: [0,0,0,0,0,0,0,0,2,9,14,11,4,3,8,10,7,5,2,1,0,0,0,0],
      history: [
        hist(0, "short_break", null, 35, 5), hist(0, "focus", "Finish Q4 budget report", 62, 25), hist(0, "focus", "Creator studio refactor", 110, 12, false),
        hist(0, "long_break", null, 140, 15), hist(1, "focus", "Review PRs", 60, 25), hist(1, "short_break", null, 90, 5),
      ],
    };
  },
  inbox_unseen: () => 3,
  list_notifications: () => [
    { id: 3, app: "Google Chrome", source: "Teams", title: "Lakshmi", body: "Need the Q4 numbers before the 3:30 sync", sender: "Lakshmi", chat: null, text: "Need the Q4 numbers before the 3:30 sync - can you send them now?", category: "urgent", summary: "Lakshmi needs Q4 numbers before 3:30 sync", reason: "manager request", during_focus: true, seen: false, received_at: ts(-12) },
    { id: 2, app: "Google Chrome", source: "Teams", title: "Aarthi Selvakumari, +3", body: "Akilesh: customer grievance agent?", sender: "Akilesh", chat: "Aarthi Selvakumari, +3", text: "customer grievance agent? or should we keep it generic", category: "fyi", summary: "Akilesh asks about grievance agent", reason: "update", during_focus: false, seen: false, received_at: ts(-40) },
    { id: 1, app: "Thunderbird", source: "Thunderbird", title: "Invoice #881", body: "Your invoice is ready", sender: "Invoice #881", chat: null, text: "Your invoice is ready", category: "fyi", summary: "Invoice #881 is ready", reason: "email", during_focus: false, seen: true, received_at: ts(-90) },
  ],
  calendar_status: () => ({ provider: "graph", account: "Sarath <sarath@example.com>", last_sync: ts(-2), error: null, can_write: true, client_id: "x", tenant: "y" }),
  calendar_events: () => [
    { num: 1, subject: "Quick sync with Ravi", start_at: ts(5), end_at: ts(20), all_day: false, location: null, join_url: "https://teams.microsoft.com/l/x", organizer: "Ravi Kumar", response: "accepted", show_as: "busy" },
    { num: 2, subject: "Design review", start_at: ts(45), end_at: ts(75), all_day: false, location: "Room 4B", join_url: null, organizer: "Kiran", response: "tentativelyAccepted", show_as: "busy" },
  ],
  plugins_info: () => [
    {
      name: "browser", status: "running", detail: null, command: "npx -y @playwright/mcp@0.0.83 --extension", triggers: ["web", "browser"], auto_all: false, log: [],
      tools: [
        ["browser_navigate", "Navigate to a URL", false, true], ["browser_click", "Perform click on a web page", false, true], ["browser_type", "Type text into editable element", false, false],
        ["browser_fill_form", "Fill multiple form fields", false, false], ["browser_file_upload", "Upload one or multiple files", false, false], ["browser_close", "Close the page", false, true],
        ["browser_snapshot", "Capture accessibility snapshot of the current page", true, false], ["browser_take_screenshot", "Take a screenshot", true, false], ["browser_console_messages", "Returns all console messages", true, false],
      ].map(([name, description, read_only, auto_approve]) => ({ name, description, read_only, auto_approve })),
    },
    { name: "files", status: "running", detail: null, command: "npx -y @modelcontextprotocol/server-filesystem ~/Documents", triggers: ["files", "folder"], auto_all: true, tools: [{ name: "read_text_file", description: "", read_only: true, auto_approve: true }, { name: "write_file", description: "Create or overwrite a file", read_only: false, auto_approve: true }], log: [] },
    { name: "github", status: "error", detail: "GITHUB_PERSONAL_ACCESS_TOKEN not set", command: "npx -y @modelcontextprotocol/server-github", triggers: ["github"], tools: [], auto_all: false, log: [] },
  ],
  teach_recent: () =>
    empty
      ? []
      : [
          { id: 1, topic: "How does HTTPS work?", title: "How HTTPS keeps you safe", level: "beginner", created_at: ts(-90) },
          { id: 2, topic: "git rebase", title: "Rebasing in Git", level: "intermediate", created_at: ts(-1500) },
        ],
  teach_lesson: async ({ topic, level }: { topic: string; level: string }) => {
    await new Promise((r) => setTimeout(r, 2500));
    return { ...LESSON, topic, level };
  },
  teach_get: () => LESSON,
  teach_ask: async ({ question }: { question: string }) => {
    await new Promise((r) => setTimeout(r, 1200));
    return {
      question,
      answer: "The certificate is like an ID card signed by someone your browser already trusts. If the signature checks out, the browser knows the site is really who it says it is.",
      diagram: {
        kind: "flow",
        nodes: [{ id: "a", label: "Site shows certificate" }, { id: "b", label: "Browser checks signature" }, { id: "c", label: "Trusted authority?" }, { id: "d", label: "Padlock shown" }],
        edges: [{ from: "a", to: "b", label: "" }, { from: "b", to: "c", label: "" }, { from: "c", to: "d", label: "yes" }],
      },
    };
  },
};

const LESSON = {
  id: 1,
  topic: "How does HTTPS work?",
  level: "beginner",
  title: "How HTTPS keeps you safe",
  hook: "Every time you log in on café Wi-Fi, HTTPS is what stops the person at the next table reading your password.",
  summary: "HTTPS wraps everything your browser and a website say to each other in encryption, so nobody in between can read or change it.",
  analogy: "It's like sending a letter in a locked box. Only the website has the key, so the postman can carry it but never open it.",
  overview: {
    kind: "flow",
    nodes: [{ id: "a", label: "You type a URL" }, { id: "b", label: "Handshake" }, { id: "c", label: "Shared secret key" }, { id: "d", label: "Encrypted browsing" }],
    edges: [{ from: "a", to: "b", label: "connect" }, { from: "b", to: "c", label: "agree" }, { from: "c", to: "d", label: "lock" }],
  },
  steps: [
    {
      title: "Say hello",
      explain: "Your browser contacts the website and says which kinds of encryption it understands. The website picks one they both know.",
      example: "Like two people agreeing to speak English before a conversation.",
      key_point: "First, both sides agree on how to talk.",
      diagram: {
        kind: "sequence",
        nodes: [{ id: "b", label: "Browser" }, { id: "s", label: "Website" }],
        edges: [{ from: "b", to: "s", label: "Hello, I speak these" }, { from: "s", to: "b", label: "Let's use this one" }],
      },
    },
    {
      title: "Check the ID",
      explain: "The website shows a certificate, a digital ID card. Your browser checks it was signed by an authority it trusts.",
      example: "A bouncer checking a passport before letting someone in.",
      key_point: "The certificate proves the site is real.",
      diagram: {
        kind: "flow",
        nodes: [{ id: "a", label: "Certificate" }, { id: "b", label: "Browser checks" }, { id: "c", label: "Trusted" }, { id: "d", label: "Warning page" }],
        edges: [{ from: "a", to: "b", label: "" }, { from: "b", to: "c", label: "valid" }, { from: "b", to: "d", label: "fake" }],
      },
    },
    {
      title: "Share a secret",
      explain: "Using clever maths, both sides create the same secret key without ever sending it across the internet.",
      example: "Mixing paint colours: easy to mix, nearly impossible to un-mix.",
      key_point: "The key is never sent, only worked out.",
      diagram: {
        kind: "tree",
        nodes: [{ id: "k", label: "Session key" }, { id: "p", label: "Public values" }, { id: "s1", label: "Browser's secret" }, { id: "s2", label: "Site's secret" }],
        edges: [{ from: "k", to: "p", label: "" }, { from: "k", to: "s1", label: "" }, { from: "k", to: "s2", label: "" }],
      },
    },
    {
      title: "Talk in code",
      explain: "Every page, password and click is now encrypted with that key. Anyone listening sees only scrambled data.",
      example: "Passing notes in a code only you and your friend know.",
      key_point: "Everything after the handshake is scrambled.",
      compare: {
        headers: ["", "HTTP", "HTTPS"],
        rows: [
          ["Can others read it?", "Yes, plain text", "No, encrypted"],
          ["Proves the site is real?", "No", "Yes, by certificate"],
          ["Address starts with", "http://", "https://"],
        ],
      },
      diagram: {
        kind: "cycle",
        nodes: [{ id: "a", label: "Encrypt" }, { id: "b", label: "Send" }, { id: "c", label: "Decrypt" }, { id: "d", label: "Reply" }],
        edges: [{ from: "a", to: "b", label: "" }, { from: "b", to: "c", label: "" }, { from: "c", to: "d", label: "" }, { from: "d", to: "a", label: "" }],
      },
    },
  ],
  terms: [
    { term: "Encryption", meaning: "Scrambling data so only someone with the key can read it." },
    { term: "Certificate", meaning: "A website's digital ID card, signed by a trusted authority." },
    { term: "Handshake", meaning: "The short setup chat before the secure connection starts." },
  ],
  mixups: [
    { myth: "The padlock means the website is safe and honest.", truth: "It only means the connection is private; a scam site can have HTTPS too." },
    { myth: "HTTPS hides which websites you visit.", truth: "Your network can still see the site's name, just not what you send or read." },
  ],
  next: ["What is a TLS certificate?", "How does public-key encryption work?", "What is a VPN?"],
  quiz: [
    { question: "Why can't someone on the same Wi-Fi read your HTTPS traffic?", options: ["The Wi-Fi blocks them", "It's encrypted with a key they don't have", "HTTPS hides your IP address"], answer: 1, why: "Only your browser and the site know the session key." },
    { question: "What does the certificate prove?", options: ["The site is fast", "The site is who it claims to be", "The site has no viruses"], answer: 1, why: "It's an ID signed by an authority your browser trusts." },
  ],
};

let cb = 0;
(window as any).__TAURI_INTERNALS__ = {
  metadata: { currentWindow: { label: params.get("view") ?? "panel" }, currentWebview: { label: params.get("view") ?? "panel" } },
  transformCallback: () => ++cb,
  invoke: async (cmd: string, args: any) => {
    if (cmd.startsWith("plugin:event")) return cb;
    const f = data[cmd];
    return f ? f(args) : null;
  },
};
export {};
