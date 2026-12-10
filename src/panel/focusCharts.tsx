// The Focus tab's charts: today at a glance, today's timeline, today's pace
// against yesterday and a usual day, and focus vs breaks over the last weeks.
import { useEffect, useRef, useState } from "react";
import { FocusStats } from "../api";
import { Balance, Block, cumulative, doneBy, fmtDelta, fmtMinutes, hourLabel } from "./focusMath";

/** Counts up to `value` when it first shows or changes, for a lively number. */
export function useCountUp(value: number, ms = 700) {
  const [shown, setShown] = useState(value);
  const from = useRef(0);
  useEffect(() => {
    const start = performance.now();
    const a = from.current;
    let raf = 0;
    const step = (t: number) => {
      const p = Math.min(1, (t - start) / ms);
      const eased = 1 - Math.pow(1 - p, 3);
      setShown(a + (value - a) * eased);
      if (p < 1) raf = requestAnimationFrame(step);
      else from.current = value;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, ms]);
  return shown;
}

function Tile({ label, value, sub, delta, tone }: { label: string; value: string; sub?: string; delta?: number; tone: "focus" | "break" | "goal" }) {
  return (
    <div className={`today-tile ${tone}`}>
      <span className="today-tile-label">
        <i className="dot" />
        {label}
      </span>
      <b className="today-tile-value">{value}</b>
      {delta !== undefined ? (
        <span className={`today-delta ${Math.abs(delta) < 1 ? "same" : delta > 0 ? "up" : "down"}`}>{fmtDelta(delta)} <span className="vs">vs yesterday</span></span>
      ) : (
        sub && <span className="today-delta same">{sub}</span>
      )}
    </div>
  );
}

/** Today's focus, breaks and pomodoros, each against yesterday, and how they balance. */
export function TodayCard({ stats, liveFocus, liveBreak, bal }: { stats: FocusStats; liveFocus: number; liveBreak: number; bal: Balance }) {
  const focus = useCountUp(liveFocus);
  const breaks = useCountUp(liveBreak);
  const t = stats.today;
  const goalP = Math.min(1, t.pomodoros / Math.max(1, t.goal));
  return (
    <div className="card today-card2">
      <div className="card-head">
        <div className="card-title">Today</div>
        <span className="muted small">{new Date().toLocaleDateString([], { weekday: "long", day: "numeric", month: "short" })}</span>
      </div>
      <div className="today-tiles">
        <Tile tone="focus" label="Focus" value={fmtMinutes(focus)} delta={liveFocus - stats.yesterday.focus_minutes} />
        <Tile tone="break" label="Breaks" value={fmtMinutes(breaks)} delta={liveBreak - stats.yesterday.break_minutes} />
        <div className="today-tile goal">
          <span className="today-tile-label">
            <i className="dot" />
            Pomodoros
          </span>
          <b className="today-tile-value">
            {t.pomodoros}
            <small>/{t.goal}</small>
          </b>
          <span className="goal-bar">
            <span style={{ width: `${goalP * 100}%` }} />
          </span>
        </div>
      </div>
      <div className="balance" title="Share of today's time spent focusing vs on breaks">
        <div className={`balance-bar ${liveFocus + liveBreak < 1 ? "empty" : ""}`}>
          {liveFocus + liveBreak >= 1 && (
            <>
              <span className="f" style={{ flexGrow: bal.focusShare }} />
              <span className="b" style={{ flexGrow: 1 - bal.focusShare }} />
            </>
          )}
        </div>
        <div className={`balance-text ${bal.tone}`}>{bal.verdict}</div>
      </div>
      {t.interrupted > 0 && (
        <div className="muted tiny">
          {t.interrupted} pomodoro{t.interrupted === 1 ? "" : "s"} stopped early today
        </div>
      )}
    </div>
  );
}

/** The element's width in px, kept up to date, so charts draw at real size instead of scaling text. */
function useWidth(fallback = 340) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(fallback);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(240, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

/** Today's sessions laid out along the clock. */
export function DayTimeline({ blocks, range, nowH }: { blocks: Block[]; range: [number, number]; nowH: number }) {
  const [wrap, W] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const [h0, h1] = range;
  const x = (h: number) => ((Math.max(h0, Math.min(h1, h)) - h0) / (h1 - h0)) * W;
  const ticks = [];
  for (let h = Math.ceil(h0); h <= h1; h++) ticks.push(h);
  const step = h1 - h0 > 12 ? 3 : 2;
  const b = hover !== null ? blocks[hover] : null;
  const clock = (h: number) => {
    const d = new Date();
    d.setHours(Math.floor(h), Math.round((h % 1) * 60), 0, 0);
    return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  };
  return (
    <div className="chart-wrap timeline-wrap" ref={wrap}>
      <svg viewBox={`0 0 ${W} 46`} className="timeline" role="img" aria-label="Today's focus and break sessions">
        {ticks.map((h) => (
          <line key={h} x1={x(h)} x2={x(h)} y1={4} y2={30} className={h % step === 0 ? "tick major" : "tick"} />
        ))}
        <rect x={0} y={8} width={W} height={18} rx={6} className="timeline-track" />
        {blocks.map((bl, i) => (
          <rect
            key={i}
            x={x(bl.start)}
            y={bl.kind === "focus" ? 8 : 12}
            width={Math.max(2.5, x(bl.end) - x(bl.start))}
            height={bl.kind === "focus" ? 18 : 10}
            rx={bl.kind === "focus" ? 4 : 3}
            className={`tl-block ${bl.kind === "focus" ? "focus" : "break"} ${bl.done || bl.live ? "" : "stopped"} ${bl.live ? "live" : ""}`}
            style={{ animationDelay: `${i * 40}ms` }}
            onMouseEnter={() => setHover(i)}
            onMouseLeave={() => setHover(null)}
          />
        ))}
        {nowH > h0 && nowH < h1 && (
          <g className="now-mark">
            <line x1={x(nowH)} x2={x(nowH)} y1={2} y2={32} />
            <circle cx={x(nowH)} cy={2} r={2.5} />
          </g>
        )}
        {ticks
          .filter((h) => h % step === 0)
          .map((h) => (
            <text key={h} x={x(h)} y={43} textAnchor="middle" className="tl-label">
              {hourLabel(h)}
            </text>
          ))}
      </svg>
      {b && (
        <div className="chart-tip" style={{ left: `${(x((b.start + b.end) / 2) / W) * 100}%`, top: "-34px" }}>
          <b>{b.title}</b>
          <span>
            {clock(b.start)}–{b.live ? "now" : clock(b.end)} · {fmtMinutes((b.end - b.start) * 60)}
            {!b.done && !b.live ? " · stopped early" : ""}
          </span>
        </div>
      )}
      {blocks.length === 0 && <div className="timeline-empty muted tiny">Nothing yet today. Your sessions will appear here.</div>}
    </div>
  );
}

/** A smooth path through points (monotone-ish cubic). */
function smooth(pts: [number, number][]) {
  if (pts.length < 2) return pts.length ? `M${pts[0][0]} ${pts[0][1]}` : "";
  let d = `M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1];
    const [x1, y1] = pts[i];
    const cx = (x0 + x1) / 2;
    d += `C${cx.toFixed(1)} ${y0.toFixed(1)} ${cx.toFixed(1)} ${y1.toFixed(1)} ${x1.toFixed(1)} ${y1.toFixed(1)}`;
  }
  return d;
}

/** Focus minutes built up over the day: today against yesterday and a usual day. */
export function PaceChart({ hours, range, nowH }: { hours: FocusStats["hours"]; range: [number, number]; nowH: number }) {
  const [wrap, W] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const [h0, h1] = range;
  const H = W > 480 ? 180 : 130;
  const top = 10;
  const base = H - 20;
  const series = {
    today: cumulative(hours.today_focus),
    yesterday: cumulative(hours.yesterday_focus),
    usual: cumulative(hours.usual_focus),
  };
  const todayNow = doneBy(hours.today_focus, nowH);
  const usualNow = doneBy(hours.usual_focus, nowH);
  const max = Math.max(30, todayNow, series.yesterday[h1 - 1] ?? 0, series.usual[h1 - 1] ?? 0) * 1.12;
  const x = (h: number) => ((h - h0) / (h1 - h0)) * W;
  const y = (m: number) => base - (m / max) * (base - top);
  // A point at the end of each hour (the start of the range is zero-ish: what was done before it).
  const line = (mins: number[], until = h1) => {
    const pts: [number, number][] = [[x(h0), y(doneBy(mins, h0))]];
    for (let h = h0 + 1; h <= Math.floor(until); h++) pts.push([x(h), y(doneBy(mins, h))]);
    if (until % 1 > 0) pts.push([x(until), y(doneBy(mins, until))]);
    return pts;
  };
  const todayPts = line(hours.today_focus, Math.min(nowH, h1));
  const todayPath = smooth(todayPts);
  const area = todayPts.length > 1 ? `${todayPath}L${todayPts[todayPts.length - 1][0]} ${base}L${todayPts[0][0]} ${base}Z` : "";
  const hasUsual = hours.usual_days > 0;
  const hasYesterday = series.yesterday[23] > 0;
  const diff = todayNow - (hasUsual ? usualNow : doneBy(hours.yesterday_focus, nowH));
  const against = hasUsual ? "your usual pace" : "yesterday at this time";
  const gridMax = Math.ceil(max / 60) * 60;
  const gridStep = gridMax > 240 ? 120 : 60;
  const grid = [];
  for (let m = gridStep; m < max; m += gridStep) grid.push(m);
  const hh = hover;

  return (
    <div className="pace">
      <div className="pace-head">
        <span className={`pace-verdict ${Math.abs(diff) < 5 ? "same" : diff > 0 ? "up" : "down"}`}>
          {hasUsual || hasYesterday
            ? Math.abs(diff) < 5
              ? `Right on ${against}`
              : `${fmtMinutes(Math.abs(diff))} ${diff > 0 ? "ahead of" : "behind"} ${against}`
            : "Your first day: tomorrow you'll see how today compares"}
        </span>
      </div>
      <div className="chart-wrap" ref={wrap}>
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="pace-chart"
          role="img"
          aria-label="Focus minutes over the day: today, yesterday and a usual day"
          onMouseMove={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            const h = h0 + Math.round(((e.clientX - r.left) / r.width) * (h1 - h0));
            setHover(Math.max(h0, Math.min(h1, h)));
          }}
          onMouseLeave={() => setHover(null)}
        >
          <defs>
            <linearGradient id="pace-fill" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.28" />
              <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
            </linearGradient>
          </defs>
          {grid.map((m) => (
            <g key={m}>
              <line x1={0} x2={W} y1={y(m)} y2={y(m)} className="grid" />
              <text x={2} y={y(m) - 3} className="grid-label">
                {m / 60}h
              </text>
            </g>
          ))}
          <line x1={0} x2={W} y1={base} y2={base} className="axis" />
          {hasUsual && <path d={smooth(line(hours.usual_focus))} className="pace-line usual" pathLength={1} />}
          {hasYesterday && <path d={smooth(line(hours.yesterday_focus))} className="pace-line yesterday" pathLength={1} />}
          {area && <path d={area} fill="url(#pace-fill)" className="pace-area" />}
          {todayPts.length > 1 && <path d={todayPath} className="pace-line today" pathLength={1} />}
          {nowH > h0 && nowH < h1 && (
            <g className="pace-now">
              <circle cx={x(nowH)} cy={y(todayNow)} r={7} className="pulse" />
              <circle cx={x(nowH)} cy={y(todayNow)} r={3.5} />
            </g>
          )}
          {hh !== null && (
            <g className="pace-hover">
              <line x1={x(hh)} x2={x(hh)} y1={top - 4} y2={base} />
              {hh <= nowH && <circle cx={x(hh)} cy={y(doneBy(hours.today_focus, hh))} r={3} className="t" />}
              {hasYesterday && <circle cx={x(hh)} cy={y(doneBy(hours.yesterday_focus, hh))} r={2.5} className="y" />}
              {hasUsual && <circle cx={x(hh)} cy={y(doneBy(hours.usual_focus, hh))} r={2.5} className="u" />}
            </g>
          )}
          {[h0, Math.round((h0 + h1) / 2), h1].map((h) => (
            <text key={h} x={x(h)} y={H - 5} textAnchor={h === h0 ? "start" : h === h1 ? "end" : "middle"} className="tl-label">
              {hourLabel(h)}
            </text>
          ))}
        </svg>
        {hh !== null && (
          <div className="chart-tip" style={{ left: `${(x(hh) / W) * 100}%`, top: "-46px" }}>
            <b>By {hourLabel(hh)}</b>
            <span>
              {hh <= nowH && `Today ${fmtMinutes(doneBy(hours.today_focus, hh))}`}
              {hasYesterday && ` · Yesterday ${fmtMinutes(doneBy(hours.yesterday_focus, hh))}`}
              {hasUsual && ` · Usual ${fmtMinutes(doneBy(hours.usual_focus, hh))}`}
            </span>
          </div>
        )}
      </div>
      <div className="legend">
        <span className="lg today">Today</span>
        {hasYesterday && <span className="lg yesterday">Yesterday</span>}
        {hasUsual && (
          <span className="lg usual" title={`Average of the ${hours.usual_days} day${hours.usual_days === 1 ? "" : "s"} you focused in the past week`}>
            Usual day
          </span>
        )}
      </div>
    </div>
  );
}

/** A bar path with rounded top corners, anchored flat on its base. */
function roundedTop(x: number, base: number, w: number, h: number, r: number) {
  const rr = Math.min(r, h, w / 2);
  return `M${x} ${base} V${base - h + rr} Q${x} ${base - h} ${x + rr} ${base - h} H${x + w - rr} Q${x + w} ${base - h} ${x + w} ${base - h + rr} V${base} Z`;
}

/** Focus and break minutes per day, stacked, with the daily goal as a line. */
export function FocusBreakChart({ days, goalMinutes }: { days: FocusStats["days"]; goalMinutes: number }) {
  const [wrap, W] = useWidth();
  const [span, setSpan] = useState<7 | 14>(7);
  const [hover, setHover] = useState<number | null>(null);
  const shown = days.slice(-span);
  const H = W > 480 ? 180 : 140;
  const top = 14;
  const base = H - 18;
  const max = Math.max(goalMinutes, ...shown.map((d) => d.focus_minutes + d.break_minutes), 60) * 1.08;
  const y = (m: number) => (m / max) * (base - top);
  const slot = W / shown.length;
  const bw = Math.min(26, slot * 0.58);
  const focusSum = shown.reduce((a, d) => a + d.focus_minutes, 0);
  const breakSum = shown.reduce((a, d) => a + d.break_minutes, 0);
  const active = shown.filter((d) => d.focus_minutes > 0).length;
  const prev = days.slice(-2 * span, -span);
  const prevFocus = prev.reduce((a, d) => a + d.focus_minutes, 0);
  const d = hover !== null ? shown[hover] : null;
  return (
    <div className="card">
      <div className="card-head">
        <div className="card-title">Focus &amp; breaks</div>
        <div className="pill-seg small" role="radiogroup" aria-label="Range">
          {([7, 14] as const).map((n) => (
            <button key={n} role="radio" aria-checked={span === n} className={span === n ? "on" : ""} onClick={() => setSpan(n)}>
              {n} days
            </button>
          ))}
        </div>
      </div>
      <div className="fb-summary">
        <span>
          <b>{fmtMinutes(focusSum)}</b> focus
        </span>
        <span>
          <b>{fmtMinutes(breakSum)}</b> breaks
        </span>
        <span>
          <b>{fmtMinutes(active ? focusSum / active : 0)}</b> a day when active
        </span>
        {span === 7 && prevFocus > 0 && (
          <span className={focusSum >= prevFocus ? "up" : "down"}>
            {focusSum >= prevFocus ? "▲" : "▼"} {Math.round(Math.abs(focusSum / prevFocus - 1) * 100)}% vs last week
          </span>
        )}
      </div>
      <div className="chart-wrap" ref={wrap}>
        <svg viewBox={`0 0 ${W} ${H}`} className="fb-chart" role="img" aria-label={`Focus and break minutes per day, last ${span} days`} key={span}>
          <line x1="0" x2={W} y1={base} y2={base} className="axis" />
          <line x1="0" x2={W} y1={base - y(goalMinutes)} y2={base - y(goalMinutes)} className="goal-line" />
          <text x={W} y={base - y(goalMinutes) - 4} textAnchor="end" className="goal-label">
            goal {fmtMinutes(goalMinutes)}
          </text>
          {shown.map((day, i) => {
            const x = i * slot + (slot - bw) / 2;
            const fh = y(day.focus_minutes);
            const bh = y(day.break_minutes);
            return (
              <g key={day.date} className={`fb-day ${day.is_today ? "today" : ""} ${hover === i ? "hot" : ""}`} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
                <rect x={i * slot} y={0} width={slot} height={H} fill="transparent" />
                <g className="fb-grow" style={{ animationDelay: `${i * 35}ms`, transformOrigin: `${x + bw / 2}px ${base}px` }}>
                  {fh > 0 && <path className="fb-focus" d={bh > 0 ? `M${x} ${base}V${base - fh}H${x + bw}V${base}Z` : roundedTop(x, base, bw, fh, 4)} />}
                  {bh > 0 && <path className="fb-break" d={roundedTop(x, base - fh - (fh > 0 ? 1.5 : 0), bw, bh, 4)} />}
                </g>
                {(span === 7 || i % 2 === shown.length % 2 || day.is_today) && (
                  <text x={x + bw / 2} y={H - 4} textAnchor="middle" className={`day-label ${day.is_today ? "today" : ""}`}>
                    {day.is_today ? "Today" : span === 7 ? day.label : day.label.slice(0, 2)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
        {d && (
          <div className="chart-tip" style={{ left: `${((hover! + 0.5) / shown.length) * 100}%` }}>
            <b>{d.is_today ? "Today" : new Date(d.date + "T12:00").toLocaleDateString([], { weekday: "long", day: "numeric", month: "short" })}</b>
            <span>
              {fmtMinutes(d.focus_minutes)} focus · {fmtMinutes(d.break_minutes)} breaks · {d.pomodoros} pomodoro{d.pomodoros === 1 ? "" : "s"}
            </span>
          </div>
        )}
      </div>
      <div className="legend">
        <span className="lg focus">Focus</span>
        <span className="lg break">Breaks</span>
        <span className="lg goal">Daily goal</span>
      </div>
    </div>
  );
}
