import { invoke } from "@tauri-apps/api/core";

/** Where Fanta stands inside her window, in px from its top-left (her feet). */
export type CompanionLayout = { x: number; y: number; dx: number; below: boolean; stealth: boolean };

export type Persona = {
  name: string;
  tagline: string;
  model: string;
  notifications: { bubbles: "messages" | "urgent" | "off" };
};

export type Provider = "local" | "anthropic" | "openai" | "gemini" | "custom";

export type BrainStatus = {
  provider: Provider;
  model: string;
  background: boolean;
  keys: Record<string, boolean>;
  models: Record<string, string>;
  local_model: string;
  /** Base URL of the user's OpenAI-compatible endpoint, empty if none. */
  custom_url: string;
};

export type Task = {
  id: number;
  title: string;
  done: boolean;
  due_at: string | null;
  remind_at: string | null;
  created_at: string;
};

export type FocusSession = {
  id: number;
  kind: "focus" | "short_break" | "long_break";
  task_id: number | null;
  started_at: string;
  ends_at: string;
  planned_minutes: number;
  paused_at: string | null;
};

export type PomodoroConfig = {
  focus_minutes: number;
  short_break_minutes: number;
  long_break_minutes: number;
  long_break_every: number;
  daily_goal: number;
  auto_start_breaks: boolean;
  auto_start_focus: boolean;
};

export type FocusStatus = {
  active: FocusSession | null;
  task_title: string | null;
  blocks_today: number;
  focus_minutes: number;
  break_minutes: number;
  config: PomodoroConfig;
  cycle_done: number;
  next_break: "short_break" | "long_break";
};

/** One day's focus and break time. */
export type DaySplit = { date: string; label: string; pomodoros: number; focus_minutes: number; break_minutes: number; is_today: boolean };

export type FocusStats = {
  /** The last 14 days, oldest first. */
  days: DaySplit[];
  yesterday: { pomodoros: number; focus_minutes: number; break_minutes: number };
  /** Minutes per clock hour (24 values) of today, yesterday and a usual day (average of the active days in the week before). */
  hours: { today_focus: number[]; today_break: number[]; yesterday_focus: number[]; usual_focus: number[]; usual_days: number };
  today: { pomodoros: number; focus_minutes: number; break_minutes: number; interrupted: number; goal: number };
  week: { date: string; label: string; pomodoros: number; minutes: number; is_today: boolean }[];
  week_pomodoros: number;
  week_minutes: number;
  streak: number;
  best_streak: number;
  last30: { pomodoros: number; focus_minutes: number; completion_rate: number; active_days: number; avg_per_active_day: number };
  by_task: { title: string; pomodoros: number; minutes: number }[];
  by_hour: number[];
  history: {
    id: number;
    kind: FocusSession["kind"];
    task_title: string | null;
    started_at: string;
    ended_at: string | null;
    planned_minutes: number;
    actual_minutes: number;
    completed: boolean;
  }[];
};

export type Category = "urgent" | "fyi" | "ignore";

export type InboxItem = {
  id: number;
  app: string;
  source: string;
  title: string;
  body: string;
  sender: string | null;
  chat: string | null;
  text: string | null;
  category: Category | "pending";
  summary: string | null;
  reason: string | null;
  during_focus: boolean;
  seen: boolean;
  received_at: string;
};

/** A message the moment it's captured, before triage (`category` may still be "pending"). */
export type Incoming = InboxItem & {
  /** The `notifications.watch` entry it matched, e.g. "webapp-team". */
  watched: string | null;
  /** Earlier messages in the same chat, oldest first. */
  context: InboxItem[];
};

export type CalEvent = {
  num: number;
  subject: string;
  start_at: string;
  end_at: string;
  all_day: boolean;
  location: string | null;
  join_url: string | null;
  organizer: string | null;
  response: string | null;
  show_as: string | null;
};

export type CalendarStatus = {
  provider: "none" | "graph" | "ics";
  account: string | null;
  last_sync: string | null;
  error: string | null;
  can_write: boolean;
  client_id: string | null;
  tenant: string | null;
};

export type DeviceCode = {
  user_code: string;
  verification_uri: string;
  expires_in: number;
  message: string;
};

export type ApprovalRequest = {
  id: number;
  tool: string;
  text: string;
  /** What "Always allow" would cover ("netflix.com", "Firefox"); null when this kind of action always asks. */
  always: string | null;
  /** Deletes or overwrites something: these always ask. */
  deletes: boolean;
};

/** Settings changed from the app (stored in the settings table, over persona.yaml). */
export type Prefs = { stealth: boolean; bubbles: "messages" | "urgent" | "off"; name: string; tone: string; version: string };

/** Something Fanta may do without asking again. */
export type Grant = { kind: "app" | "site"; key: string; label: string; created: string };

/** Which message a reply box is answering. Sent as the "ui://reply-to" event. */
export type ReplyTarget = { id: number; sender: string; chat: string | null; text: string };

export type PluginTool = { name: string; description: string; read_only: boolean; auto_approve: boolean };

export type AppCli = { app: string; path: string; description: string | null };

/** A timer ran out (sent as `focus://finished`). */
export type FocusFinished = {
  kind: "focus" | "short_break" | "long_break";
  today: number;
  goal: number;
  next: "focus" | "short_break" | "long_break";
  next_minutes: number;
  /** The next session already started on its own. */
  auto_started: boolean;
};

export type BrowserMode = { installed: boolean; uses_my_chrome: boolean; has_token: boolean };

export type PluginInfo = {
  name: string;
  /** "sleeping": not running to save memory; wakes on its first use. */
  status: "disabled" | "sleeping" | "starting" | "running" | "error";
  detail: string | null;
  command: string;
  triggers: string[];
  tools: PluginTool[];
  /** Every action runs without asking. */
  auto_all: boolean;
  log: string[];
};

export type VoiceStatus = {
  installed: boolean;
  installing: boolean;
  listening: boolean;
  speaking: boolean;
  speak_mode: "voice" | "always" | "never";
  download_mb: number;
};

export type Level = "kid" | "beginner" | "intermediate";

/** A diagram as nodes and edges; the Teacher view lays it out and draws it as SVG. */
export type DiagramSpec = {
  kind: "flow" | "sequence" | "tree" | "cycle";
  nodes: { id: string; label: string }[];
  edges: { from: string; to: string; label: string }[];
};

export type Lesson = {
  id: number;
  topic: string;
  level: Level;
  title: string;
  summary: string;
  /** Why it's worth knowing. Lessons saved before it existed have none. */
  hook?: string;
  analogy: string;
  overview: DiagramSpec;
  steps: {
    title: string;
    explain: string;
    example: string;
    key_point: string;
    /** No nodes when the step is better without one. */
    diagram: DiagramSpec;
    /** A side-by-side table; empty headers when there's nothing to compare. */
    compare?: { headers: string[]; rows: string[][] };
  }[];
  terms: { term: string; meaning: string }[];
  /** Common misconceptions. */
  mixups?: { myth: string; truth: string }[];
  quiz: { question: string; options: string[]; answer: number; why: string }[];
  /** Topics to learn next. */
  next?: string[];
};

export type LessonInfo = { id: number; topic: string; title: string; level: Level; created_at: string };
export type LessonAnswer = { question: string; answer: string; diagram: DiagramSpec };

export const api = {
  persona: () => invoke<Persona>("get_persona"),
  history: () => invoke<{ role: string; content: string }[]>("get_history"),
  send: (text: string) => invoke<string>("send_message", { text }),
  listTasks: (includeDone: boolean) => invoke<Task[]>("list_tasks", { includeDone }),
  addTask: (title: string) => invoke<Task>("add_task", { title }),
  setTaskDone: (id: number, done: boolean) => invoke<void>("set_task_done", { id, done }),
  deleteTask: (id: number) => invoke<void>("delete_task", { id }),
  focusStatus: () => invoke<FocusStatus>("focus_status"),
  /** Resolves to a note when the block was shortened for a meeting. */
  startFocus: (minutes?: number, taskId?: number) => invoke<string | null>("start_focus", { minutes, taskId }),
  stopFocus: () => invoke<void>("stop_focus"),
  startBreak: (long?: boolean, minutes?: number) => invoke<void>("start_break", { long, minutes }),
  pauseFocus: () => invoke<void>("pause_focus"),
  resumeFocus: () => invoke<void>("resume_focus"),
  extendFocus: (minutes: number) => invoke<void>("extend_focus", { minutes }),
  skipFocus: () => invoke<void>("skip_focus"),
  focusStats: () => invoke<FocusStats>("focus_stats"),
  setPomodoroConfig: (config: PomodoroConfig) => invoke<void>("pomodoro_config_set", { config }),
  listNotifications: (category?: Category) => invoke<InboxItem[]>("list_notifications", { category }),
  inboxUnseen: () => invoke<number>("inbox_unseen"),
  markInboxSeen: () => invoke<void>("mark_inbox_seen"),
  setNotificationCategory: (id: number, category: Category) =>
    invoke<void>("set_notification_category", { id, category }),
  /** `remember`: "Always allow" - don't ask again for the same app or site. */
  answerApproval: (id: number, approved: boolean, remember = false) => invoke<void>("answer_approval", { id, approved, remember }),
  grantsList: () => invoke<Grant[]>("grants_list"),
  prefsGet: () => invoke<Prefs>("prefs_get"),
  /** Stealth mode: Fanta shrinks to an icon in the top-right corner; the panel hangs below it. */
  stealthSet: (on: boolean) => invoke<void>("stealth_set", { on }),
  bubblesSet: (mode: Prefs["bubbles"]) => invoke<void>("bubbles_set", { mode }),
  /** Name and talk style; they apply after a restart. */
  personaSet: (name: string, tone: string) => invoke<void>("persona_set", { name, tone }),
  restartApp: () => invoke<void>("restart_app"),
  grantRemove: (kind: string, key: string) => invoke<void>("grant_remove", { kind, key }),
  chatStop: () => invoke<void>("chat_stop"),
  calendarStatus: () => invoke<CalendarStatus>("calendar_status"),
  calendarSignIn: (clientId: string, tenant: string) => invoke<DeviceCode>("calendar_sign_in", { clientId, tenant }),
  calendarConnectIcs: (url: string) => invoke<number>("calendar_connect_ics", { url }),
  calendarDisconnect: () => invoke<void>("calendar_disconnect"),
  calendarSync: () => invoke<void>("calendar_sync"),
  calendarEvents: (from: string, to: string) => invoke<CalEvent[]>("calendar_events", { from, to }),
  openLink: (url: string) => invoke<void>("open_link", { url }),
  togglePanel: () => invoke<void>("toggle_panel"),
  hidePanel: () => invoke<void>("hide_panel"),
  expandPanel: (expanded: boolean) => invoke<void>("expand_panel", { expanded }),
  panelExpanded: () => invoke<boolean>("panel_expanded"),
  minimizePanel: () => invoke<void>("minimize_panel"),
  dragCompanion: () => invoke<void>("drag_companion"),
  /** Starts dragging Fanta herself; her new spot is taken once the drag ends. */
  companionDrag: () => invoke<void>("companion_drag"),
  /** Resizes her window for a bubble; resolves to where she stands in it (see windows.rs). */
  companionBubble: (visible: boolean) => invoke<CompanionLayout>("companion_bubble", { visible }),
  pluginsInfo: () => invoke<PluginInfo[]>("plugins_info"),
  appClis: () => invoke<AppCli[]>("app_clis"),
  pluginAddDesktop: () => invoke<void>("plugin_add_desktop"),
  browserMode: () => invoke<BrowserMode>("browser_mode"),
  browserUseMyChrome: (token?: string) => invoke<void>("browser_use_my_chrome", { token: token ?? null }),
  browserUseSeparate: () => invoke<void>("browser_use_separate"),
  pluginsReload: () => invoke<void>("plugins_reload"),
  pluginAdd: (name: string, command: string, triggers: string) => invoke<void>("plugin_add", { name, command, triggers }),
  pluginRemove: (name: string) => invoke<void>("plugin_remove", { name }),
  pluginSetEnabled: (name: string, enabled: boolean) => invoke<void>("plugin_set_enabled", { name, enabled }),
  pluginSetAutoApproveAll: (name: string, all: boolean) => invoke<void>("plugin_set_auto_approve_all", { name, all }),
  pluginSetAutoApprove: (name: string, tool: string, auto: boolean) =>
    invoke<void>("plugin_set_auto_approve", { name, tool, auto }),
  openConfigDir: () => invoke<void>("open_config_dir"),
  brainStatus: () => invoke<BrainStatus>("brain_status"),
  brainSaveKey: (provider: Provider, key: string) => invoke<void>("brain_save_key", { provider, key }),
  brainConfigure: (provider: Provider, model: string | null, background: boolean) =>
    invoke<void>("brain_configure", { provider, model, background }),
  brainModels: (provider: Provider, key?: string) => invoke<string[]>("brain_models", { provider, key }),
  /** Saves an OpenAI-compatible endpoint's base URL; returns it tidied (e.g. without /chat/completions). */
  brainSetCustomUrl: (url: string) => invoke<string>("brain_set_custom_url", { url }),
  /** Sends the user's own text to the Teams chat a message came from; returns the chat's name. */
  teamsReply: (notificationId: number, text: string) => invoke<string>("teams_reply", { notificationId, text }),
  soundsGet: () => invoke<boolean>("sounds_get"),
  soundsSet: (on: boolean) => invoke<void>("sounds_set", { on }),
  soundsPreview: (which: "focus" | "break") => invoke<void>("sounds_preview", { which }),
  voiceStatus: () => invoke<VoiceStatus>("voice_status"),
  voiceInstall: () => invoke<void>("voice_install"),
  voiceListen: () => invoke<void>("voice_listen"),
  voiceSpeak: (text: string) => invoke<void>("voice_speak", { text }),
  voiceStop: () => invoke<void>("voice_stop"),
  voiceSetMode: (mode: VoiceStatus["speak_mode"]) => invoke<void>("voice_set_mode", { mode }),
  voiceShouldSpeak: (byVoice: boolean) => invoke<boolean>("voice_should_speak", { byVoice }),
  teachLesson: (topic: string, level: Level) => invoke<Lesson>("teach_lesson", { topic, level }),
  teachAsk: (lessonId: number, question: string) => invoke<LessonAnswer>("teach_ask", { lessonId, question }),
  teachGet: (id: number) => invoke<Lesson>("teach_get", { id }),
  teachRecent: () => invoke<LessonInfo[]>("teach_recent"),
  teachDelete: (id: number) => invoke<void>("teach_delete", { id }),
};

/** Local "YYYY-MM-DD HH:MM:SS" for a Date, matching the backend. */
export function toTs(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export function hm(ts: string): string {
  return parseTs(ts).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

/** Backend timestamps are local "YYYY-MM-DD HH:MM:SS". */
export function parseTs(ts: string): Date {
  return new Date(ts.replace(" ", "T"));
}

export function friendlyTime(ts: string): string {
  const d = parseTs(ts);
  const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const today = new Date();
  const tomorrow = new Date(today.getTime() + 86_400_000);
  if (d.toDateString() === today.toDateString()) return time;
  if (d.toDateString() === tomorrow.toDateString()) return `tomorrow ${time}`;
  return `${d.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })} ${time}`;
}
