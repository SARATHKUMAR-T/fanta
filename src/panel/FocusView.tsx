import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { api, FocusSession, FocusStats, hm, parseTs, PomodoroConfig, Task } from "../api";
import Character from "../companion/Character";
import { CheckIcon, ChevronDownIcon, GearIcon, PauseIcon, PlayIcon, SkipIcon, StopIcon } from "../ui/Icons";
import { Burst, Petals, Sparkle, Twinkles } from "../ui/kawaii";
import { Select } from "../ui/Select";
import { mmss, startFocus, useFocusStatus } from "./focus";
import { DayTimeline, FocusBreakChart, PaceChart, TodayCard } from "./focusCharts";
import { balance, fmtMinutes, hourOf, hourRange, todayBlocks } from "./focusMath";

const KIND_LABEL = { focus: "Focus", short_break: "Short break", long_break: "Long break" } as const;
const FOCUS_PRESETS = [15, 25, 45, 60];
type Mode = "focus" | "short_break" | "long_break";

/**
 * The session's progress, updated once a second while the Focus tab is on
 * screen; a CSS transition on the arc makes it glide between updates.
 */
function useSmoothProgress(s: FocusSession | null, visible: boolean) {
  const [p, setP] = useState(0);
  useEffect(() => {
    if (!s) return setP(0);
    const total = Math.max(1, s.planned_minutes) * 60_000;
    const end = parseTs(s.ends_at).getTime();
    const calc = () => Math.min(1, Math.max(0, 1 - (end - (s.paused_at ? parseTs(s.paused_at).getTime() : Date.now())) / total));
    setP(calc());
    if (s.paused_at || !visible) return;
    const t = setInterval(() => setP(calc()), 1000);
    return () => clearInterval(t);
  }, [s?.id, s?.ends_at, s?.paused_at, s?.planned_minutes, visible]);
  return p;
}

/** A point on the ring, `p` of the way round from 12 o'clock. */
function onRing(p: number, r: number, c = 90) {
  const a = p * Math.PI * 2 - Math.PI / 2;
  return { x: c + r * Math.cos(a), y: c + r * Math.sin(a) };
}

const STAR_PATH = "M0-7c.4 3.6 3 6.3 7 7-4 .7-6.6 3.4-7 7-.4-3.6-3-6.3-7-7 4-.7 6.6-3.4 7-7Z";

/** The big countdown ring: a gradient arc led by a shooting star, with milestone stars that light up. */
function Ring({ progress, kind, running, done, children }: { progress: number; kind: string; running: boolean; done: boolean; children: React.ReactNode }) {
  const r = 78;
  const c = 2 * Math.PI * r;
  const head = onRing(progress, r);
  const brk = kind === "short_break" || kind === "long_break";
  return (
    <div className={`big-ring ${kind} ${running ? "running" : ""} ${done ? "done" : ""}`}>
      <span className="ring-aura" aria-hidden />
      <svg viewBox="0 0 180 180" width="180" height="180" aria-hidden>
        <defs>
          {/* the arc is drawn rotated -90°, so these points are 12 o'clock and 6 o'clock on screen */}
          <linearGradient id="ring-grad" gradientUnits="userSpaceOnUse" x1="168" y1="90" x2="12" y2="90">
            <stop offset="0%" stopColor={brk ? "var(--gold)" : "var(--pink)"} />
            <stop offset="100%" stopColor={brk ? "var(--pink)" : "var(--accent)"} />
          </linearGradient>
        </defs>
        <circle cx="90" cy="90" r={r} className="track" />
        {/* a faint dotted "night sky" inside the track */}
        <circle cx="90" cy="90" r={r - 12} className="inner-dots" />
        <circle cx="90" cy="90" r={r} className="arc" stroke="url(#ring-grad)" strokeDasharray={c} strokeDashoffset={c * (1 - progress)} transform="rotate(-90 90 90)" />
        {[0.25, 0.5, 0.75].map((m) => {
          const at = onRing(m, r);
          return (
            <g key={m} className={`milestone ${progress >= m ? "lit" : ""}`} transform={`translate(${at.x} ${at.y})`}>
              <path d={STAR_PATH} transform="scale(0.62)" />
            </g>
          );
        })}
        {progress > 0.004 &&
          [0.05, 0.09, 0.13].map((back, i) => {
            const t = onRing(Math.max(0, progress - back), r);
            return progress - back > 0 ? (
              <circle key={i} className={`trail t${i}`} cx={t.x} cy={t.y} r={2.4 - i * 0.6} />
            ) : null;
          })}
        {progress > 0.004 && (
          <g transform={`translate(${head.x} ${head.y})`}>
            <circle className="head-glow" r="9" />
            <g className="head-star">
              <path d={STAR_PATH} transform="scale(1.15)" />
            </g>
          </g>
        )}
      </svg>
      <div className="ring-center">{children}</div>
    </div>
  );
}

function HourChart({ byHour }: { byHour: number[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const hours = byHour.slice(6, 24); // 6:00 to 23:00 - nights are empty for most people
  const max = Math.max(1, ...hours);
  const best = hours.indexOf(Math.max(...hours));
  return (
    <div className="chart-wrap">
      <div className="hour-chart" role="img" aria-label="Pomodoros by starting hour, last 30 days">
        {hours.map((n, i) => (
          <div key={i} className="hour-col" onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
            <div className={`hour-bar ${n === 0 ? "zero" : ""}`} style={{ height: `${n === 0 ? 3 : 8 + (n / max) * 44}px` }} />
            {/* every column keeps a label slot so all bars share one baseline */}
            <span className={i === best && n > 0 ? "best" : ""}>{i % 3 === 0 || (i === best && n > 0) ? i + 6 : ""}</span>
          </div>
        ))}
      </div>
      {hover !== null && (
        <div className="chart-tip" style={{ left: `${((hover + 0.5) / hours.length) * 100}%` }}>
          <b>
            {hover + 6}:00–{hover + 7}:00
          </b>
          <span>{hours[hover]} pomodoros started</span>
        </div>
      )}
    </div>
  );
}

function Settings({ config, onSaved }: { config: PomodoroConfig; onSaved: () => void }) {
  const [c, setC] = useState(config);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setC(config), [config]);
  const num = (key: keyof PomodoroConfig, label: string, unit: string, min: number, max: number) => (
    <label className="num-field">
      <span>{label}</span>
      <div className="stepper">
        <button onClick={() => setC({ ...c, [key]: Math.max(min, (c[key] as number) - 1) })}>−</button>
        <input
          type="number"
          min={min}
          max={max}
          value={c[key] as number}
          onChange={(e) => setC({ ...c, [key]: Math.min(max, Math.max(min, Number(e.target.value) || min)) })}
        />
        <button onClick={() => setC({ ...c, [key]: Math.min(max, (c[key] as number) + 1) })}>+</button>
        <em>{unit}</em>
      </div>
    </label>
  );
  return (
    <div className="timer-settings">
      {num("focus_minutes", "Focus", "min", 1, 180)}
      {num("short_break_minutes", "Short break", "min", 1, 60)}
      {num("long_break_minutes", "Long break", "min", 1, 120)}
      {num("long_break_every", "Long break every", "pomodoros", 2, 12)}
      {num("daily_goal", "Daily goal", "pomodoros", 1, 30)}
      <label className="check">
        <input type="checkbox" checked={c.auto_start_breaks} onChange={(e) => setC({ ...c, auto_start_breaks: e.target.checked })} />
        <span>Start breaks automatically</span>
      </label>
      <label className="check">
        <input type="checkbox" checked={c.auto_start_focus} onChange={(e) => setC({ ...c, auto_start_focus: e.target.checked })} />
        <span>Start the next pomodoro automatically after a break</span>
      </label>
      <div className="form-actions">
        <button
          className="btn primary"
          onClick={async () => {
            try {
              await api.setPomodoroConfig(c);
              setError(null);
              onSaved();
            } catch (e) {
              setError(String(e));
            }
          }}
        >
          Save
        </button>
      </div>
      {error && <p className="error-text">{error}</p>}
    </div>
  );
}

export default function FocusView({ visible }: { visible: boolean }) {
  const { status, remaining } = useFocusStatus();
  const [stats, setStats] = useState<FocusStats | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [taskId, setTaskId] = useState<number | undefined>(undefined);
  const [showSettings, setShowSettings] = useState(false);
  const [mode, setMode] = useState<Mode>("focus");
  const [minutes, setMinutes] = useState<number | null>(null);
  // A short celebration on the ring when a session runs out.
  const [justDone, setJustDone] = useState<FocusSession["kind"] | null>(null);
  const prev = useRef<FocusSession | null>(null);
  const s = status?.active ?? null;
  const progress = useSmoothProgress(s, visible);

  useEffect(() => {
    if (!visible) return;
    const refresh = () => api.focusStats().then(setStats);
    const refreshTasks = () => api.listTasks(false).then(setTasks);
    refresh();
    refreshTasks();
    const subs = [listen("focus://changed", refresh), listen("tasks://changed", refreshTasks)];
    // Often enough that today's minutes keep up with a running timer.
    const t = setInterval(refresh, 30_000);
    return () => {
      subs.forEach((p) => p.then((f) => f()));
      clearInterval(t);
    };
  }, [visible]);

  // Detect a session that ran out (rather than being stopped) to celebrate on the ring.
  useEffect(() => {
    const was = prev.current;
    prev.current = s;
    if (was && was.id !== s?.id && !was.paused_at && parseTs(was.ends_at).getTime() - Date.now() < 3000) {
      setJustDone(was.kind);
      const t = setTimeout(() => setJustDone(null), 2600);
      return () => clearTimeout(t);
    }
  }, [s?.id]);

  // Space starts, pauses and resumes while this tab is showing.
  const toggleRef = useRef<() => void>(() => {});
  useEffect(() => {
    if (!visible) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "Space" || (e.target as HTMLElement).closest("input, textarea, select, button, [contenteditable], [role=listbox]")) return;
      e.preventDefault();
      toggleRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [visible]);

  if (!status) return null;
  const cfg = status.config;
  const paused = !!s?.paused_at;
  const kind = s?.kind ?? "idle";
  const inSet = status.cycle_done % cfg.long_break_every;
  const focusMins = minutes ?? cfg.focus_minutes;
  const presets = [...new Set([...FOCUS_PRESETS, cfg.focus_minutes])].sort((a, b) => a - b);
  const idleMinutes = mode === "focus" ? focusMins : mode === "short_break" ? cfg.short_break_minutes : cfg.long_break_minutes;

  const start = () => {
    if (mode === "focus") startFocus(focusMins === cfg.focus_minutes ? undefined : focusMins, taskId);
    else api.startBreak(mode === "long_break");
  };
  toggleRef.current = () => (s ? (paused ? api.resumeFocus() : api.pauseFocus()) : start());

  const nextUp = !s
    ? null
    : s.kind === "focus"
      ? `${status.next_break === "long_break" ? "Long" : "Short"} break · ${status.next_break === "long_break" ? cfg.long_break_minutes : cfg.short_break_minutes} min${cfg.auto_start_breaks ? ", starts by itself" : ""}`
      : `Focus · ${cfg.focus_minutes} min${cfg.auto_start_focus ? ", starts by itself" : ""}`;
  const endsAt = s && !paused ? new Date(Date.now() + remaining).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : null;

  // Session log grouped by day.
  const days: { day: string; items: FocusStats["history"] }[] = [];
  for (const h of stats?.history ?? []) {
    const day = parseTs(h.started_at).toDateString();
    const last = days[days.length - 1];
    if (last?.day === day) last.items.push(h);
    else days.push({ day, items: [h] });
  }
  const dayName = (d: string) => {
    const today = new Date().toDateString();
    const yesterday = new Date(Date.now() - 86_400_000).toDateString();
    return d === today ? "Today" : d === yesterday ? "Yesterday" : new Date(d).toLocaleDateString([], { weekday: "long", day: "numeric", month: "short" });
  };

  const now = new Date();
  const nowH = hourOf(now);
  const range = stats ? hourRange([stats.hours.today_focus, stats.hours.today_break, stats.hours.yesterday_focus, stats.hours.usual_focus], nowH) : ([8, 18] as [number, number]);
  const blocks = stats ? todayBlocks(stats.history, s, status.task_title, now) : [];
  const bal = stats ? balance(stats.today.focus_minutes, stats.today.break_minutes, cfg.focus_minutes) : null;

  return (
    <section className="focus-view">
      {/* ---- timer ---- */}
      <div className={`card timer-card ${kind} ${s ? "" : `idle-${mode}`} ${paused ? "paused" : ""}`}>
        {(kind === "short_break" || kind === "long_break") && !paused && <Petals count={8} />}
        {kind === "focus" && !paused && <Twinkles count={5} className="timer-twinkles" />}
        <div className="timer-buddy" aria-hidden>
          <Character mood={justDone ? "proud" : paused ? "sleepy" : kind === "focus" ? "focus" : s ? "happy" : "idle"} size={52} face />
        </div>

        {!s && (
          <div className="pill-seg mode-pick" role="radiogroup" aria-label="What to start">
            {(["focus", "short_break", "long_break"] as Mode[]).map((m) => (
              <button key={m} role="radio" aria-checked={mode === m} className={mode === m ? "on" : ""} onClick={() => setMode(m)}>
                {KIND_LABEL[m]}
              </button>
            ))}
          </div>
        )}

        <Ring progress={s ? progress : 0} kind={s ? kind : mode} running={!!s && !paused} done={!!justDone}>
          {justDone ? (
            <div className="ring-done">
              <span className="ring-done-check">
                <CheckIcon size={26} />
              </span>
              <Burst count={14} spread={70} big />
              <b>{justDone === "focus" ? "Pomodoro done!" : "Break over"}</b>
            </div>
          ) : (
            <>
              <div className="ring-kind">
                {s && !paused && <Sparkle size={9} tone={s.kind === "focus" ? "pink" : "gold"} className="kw-twinkle-inline" />}
                {s ? (paused ? "Paused" : KIND_LABEL[s.kind]) : `Ready to ${mode === "focus" ? "focus" : "rest"}`}
              </div>
              <div className="ring-time" key={s ? "run" : `${mode}-${idleMinutes}`}>
                {s ? mmss(remaining) : `${idleMinutes}:00`}
              </div>
              {s ? (
                <div className="ring-task">{paused ? "Space to resume" : status.task_title ?? `ends at ${endsAt}`}</div>
              ) : (
                <div className="ring-task">Space to start</div>
              )}
            </>
          )}
        </Ring>

        <div className="cycle" title={`Long break after every ${cfg.long_break_every} pomodoros`}>
          {Array.from({ length: cfg.long_break_every }, (_, i) => (
            <span key={i} className={`cycle-dot ${i < inSet ? "done" : ""} ${i === inSet && kind === "focus" ? "now" : ""}`} />
          ))}
          <span className="muted tiny">
            {status.next_break === "long_break" && kind !== "focus" ? "long break earned" : `${cfg.long_break_every - inSet} to a long break`}
          </span>
        </div>

        {s ? (
          <>
            <div className="timer-controls labelled">
              <button className="ctl" onClick={() => api.extendFocus(5)} title="Add 5 minutes">
                <span className="round-btn">+5</span>
                <span>Add 5 min</span>
              </button>
              <button className="ctl main" onClick={() => (paused ? api.resumeFocus() : api.pauseFocus())} title={paused ? "Resume (Space)" : "Pause (Space)"}>
                <span className="round-btn big">{paused ? <PlayIcon size={22} /> : <PauseIcon size={22} />}</span>
                <span>{paused ? "Resume" : "Pause"}</span>
              </button>
              <button className="ctl" onClick={() => api.skipFocus()} title={s.kind === "focus" ? "Finish now and start the break" : "End the break"}>
                <span className="round-btn">
                  <SkipIcon size={18} />
                </span>
                <span>{s.kind === "focus" ? "Skip to break" : "End break"}</span>
              </button>
              <button className="ctl" onClick={() => api.stopFocus()} title="Stop without counting it">
                <span className="round-btn">
                  <StopIcon size={16} />
                </span>
                <span>Stop</span>
              </button>
            </div>
            {nextUp && (
              <div className="next-up">
                <span className="muted">Up next</span> {nextUp}
              </div>
            )}
          </>
        ) : (
          <>
            {mode === "focus" && (
              <>
                <div className="presets" role="radiogroup" aria-label="Focus length">
                  {presets.map((m) => (
                    <button key={m} role="radio" aria-checked={focusMins === m} className={focusMins === m ? "on" : ""} onClick={() => setMinutes(m)}>
                      {m}
                      <small>min</small>
                    </button>
                  ))}
                </div>
                <Select
                  className="task-pick"
                  value={taskId ?? 0}
                  onChange={(v) => setTaskId(v || undefined)}
                  options={[{ value: 0, label: "No task, just focus" }, ...tasks.map((t) => ({ value: t.id, label: t.title }))]}
                />
              </>
            )}
            <button className={`btn primary big-start ${mode !== "focus" ? "rest" : ""}`} onClick={start}>
              <PlayIcon size={16} /> {mode === "focus" ? `Start focus · ${focusMins} min` : `Start ${KIND_LABEL[mode].toLowerCase()} · ${idleMinutes} min`}
            </button>
          </>
        )}
      </div>

      {stats && bal && (
        <>
          <TodayCard stats={stats} liveFocus={stats.today.focus_minutes} liveBreak={stats.today.break_minutes} bal={bal} />

          {/* ---- your day ---- */}
          <div className="card">
            <div className="card-head">
              <div className="card-title">Your day</div>
              <span className="legend inline">
                <span className="lg focus">Focus</span>
                <span className="lg break">Break</span>
              </span>
            </div>
            <DayTimeline blocks={blocks} range={range} nowH={nowH} />
            <PaceChart hours={stats.hours} range={range} nowH={nowH} />
          </div>

          <FocusBreakChart days={stats.days} goalMinutes={stats.today.goal * cfg.focus_minutes} />

          {/* ---- KPIs ---- */}
          <div className="kpis">
            <div className="kpi">
              <div className="kpi-value">🔥 {stats.streak}</div>
              <div className="kpi-label">day streak · best {stats.best_streak}</div>
            </div>
            <div className="kpi">
              <div className="kpi-value">{(stats.last30.focus_minutes / 60).toFixed(1)}h</div>
              <div className="kpi-label">focused · 30 days</div>
            </div>
            <div className="kpi">
              <div className="kpi-value">{Math.round(stats.last30.completion_rate * 100)}%</div>
              <div className="kpi-label">finished, not stopped</div>
            </div>
            <div className="kpi">
              <div className="kpi-value">{stats.last30.avg_per_active_day.toFixed(1)}</div>
              <div className="kpi-label">pomodoros per active day</div>
            </div>
          </div>

          {/* ---- tasks & hours ---- */}
          {stats.by_task.length > 0 && (
            <div className="card">
              <div className="card-head">
                <div className="card-title">Where your focus went</div>
                <span className="muted small">30 days</span>
              </div>
              <ul className="task-bars">
                {stats.by_task.map((t, i) => {
                  const max = Math.max(...stats.by_task.map((x) => x.minutes), 1);
                  return (
                    <li key={t.title} title={`${t.pomodoros} pomodoros · ${fmtMinutes(t.minutes)}`}>
                      <div className="task-bar-label">
                        <span>{t.title}</span>
                        <b>
                          {t.pomodoros} · {fmtMinutes(t.minutes)}
                        </b>
                      </div>
                      <div className="task-bar-track">
                        <div className="task-bar-fill" style={{ width: `${(t.minutes / max) * 100}%`, animationDelay: `${i * 60}ms` }} />
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {stats.by_hour.some((n) => n > 0) && (
            <div className="card">
              <div className="card-head">
                <div className="card-title">Best focus hours</div>
                <span className="muted small">30 days</span>
              </div>
              <HourChart byHour={stats.by_hour} />
            </div>
          )}

          {/* ---- history ---- */}
          <div className="card">
            <div className="card-title">History</div>
            {days.length === 0 && <p className="muted small">Finished pomodoros and breaks show up here.</p>}
            {days.slice(0, 7).map((d) => (
              <div key={d.day} className="history-day">
                <div className="history-day-name">
                  {dayName(d.day)}
                  <span className="muted">
                    {" "}
                    · {d.items.filter((i) => i.kind === "focus" && i.completed).length} pomodoros
                  </span>
                </div>
                <ul>
                  {d.items.map((h) => (
                    <li key={h.id} className={`history-item ${h.kind} ${h.completed ? "" : "stopped"}`}>
                      <span className="history-icon" aria-hidden />
                      <span className="history-time" title={h.ended_at ? `${hm(h.started_at)}–${hm(h.ended_at)}` : undefined}>
                        {hm(h.started_at)}
                      </span>
                      <span className="history-what">{h.kind === "focus" ? h.task_title ?? "Focus" : KIND_LABEL[h.kind]}</span>
                      <span className="history-min">
                        {h.completed ? fmtMinutes(h.actual_minutes) : `stopped at ${fmtMinutes(h.actual_minutes)}`}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </>
      )}

      {/* ---- settings ---- */}
      <div className="card">
        <button className={`settings-toggle ${showSettings ? "open" : ""}`} onClick={() => setShowSettings(!showSettings)} aria-expanded={showSettings}>
          <span>
            <GearIcon size={17} /> Timer settings
          </span>
          <span className="muted small">
            {cfg.focus_minutes}/{cfg.short_break_minutes}/{cfg.long_break_minutes} min <span className="chev"><ChevronDownIcon size={15} /></span>
          </span>
        </button>
        {showSettings && <Settings config={cfg} onSaved={() => setShowSettings(false)} />}
      </div>
    </section>
  );
}
