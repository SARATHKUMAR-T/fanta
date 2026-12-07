import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { DiagramSpec } from "../api";
import { CloseIcon, ExpandIcon, PauseIcon, PlayIcon, RefreshIcon } from "../ui/Icons";
import { Sparkle } from "../ui/kawaii";
import { EDGE_TEXT, Layout, layout, Measure, NODE_TEXT } from "./diagramLayout";
import { Frame, playFrames, seenBy } from "./diagramPlay";

const FAMILY = '"Inter Variable", Inter, system-ui, sans-serif';

let ctx: CanvasRenderingContext2D | null | undefined;
/** Text width from the real font, or a fair guess where there's no canvas. */
const measure: Measure = (text, size, weight) => {
  if (ctx === undefined) ctx = document.createElement("canvas").getContext?.("2d") ?? null;
  if (!ctx) return text.length * size * 0.56;
  ctx.font = `${weight} ${size}px ${FAMILY}`;
  return ctx.measureText(text).width;
};

const KIND_LABEL: Record<DiagramSpec["kind"], string> = {
  flow: "Process",
  sequence: "Sequence",
  tree: "Structure",
  cycle: "Cycle",
};

/** What to look for in each kind, shown beside its name. */
const KIND_HINT: Record<DiagramSpec["kind"], string> = {
  flow: "follow the arrows",
  sequence: "messages in order, top to bottom",
  tree: "a whole and its parts",
  cycle: "goes round and repeats",
};

function KindGlyph({ kind }: { kind: DiagramSpec["kind"] }) {
  const p = { fill: "none", stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden>
      {kind === "flow" && <path {...p} d="M8 2v4M8 10v4M5.5 12 8 14.5 10.5 12M4 6h8v4H4z" />}
      {kind === "sequence" && <path {...p} d="M3 2v12M13 2v12M3 5h8M9 3.5 11 5 9 6.5M13 10H5M7 8.5 5 10l2 1.5" />}
      {kind === "tree" && <path {...p} d="M6 2h4v3H6zM8 5v3M3 8h10M3 8v2M13 8v2M1.5 10h3v3h-3zM11.5 10h3v3h-3z" />}
      {kind === "cycle" && <path {...p} d="M13 8a5 5 0 1 1-1.5-3.6M13 2.5v2.5h-2.5" />}
    </svg>
  );
}

/** Text lines centred on (x, y). */
function Lines({ lines, x, y, line, className }: { lines: string[]; x: number; y: number; line: number; className: string }) {
  const first = y - ((lines.length - 1) * line) / 2;
  return (
    <text className={className} x={x} y={first} textAnchor="middle" dominantBaseline="central">
      {lines.map((l, i) => (
        <tspan key={i} x={x} y={first + i * line}>
          {l}
        </tspan>
      ))}
    </text>
  );
}

/** Each box and line fades in after the one before it, so the eye follows the flow. */
const delay = (order: number) => ({ animationDelay: `${0.06 + order * 0.07}s` });

/** What playback shows: lit (current), seen (already happened) and everything else dimmed. */
type PlayView = { frame: Frame; seenNodes: Set<string>; seenLinks: Set<number>; tick: number; hopMs: number };

function Drawing({ l, arrow, play }: { l: Layout; arrow: string; play: PlayView | null }) {
  const nodeState = (id: string) => (!play ? "" : play.frame.nodes.includes(id) ? "pl-active" : play.seenNodes.has(id) ? "pl-seen" : "pl-dim");
  const linkState = (i: number) => (!play ? "" : play.frame.link === i ? "pl-active" : play.seenLinks.has(i) ? "pl-seen" : "pl-dim");
  const hop = play?.frame.link ?? null;
  return (
    <svg
      className={`dg ${play ? "playing" : ""}`}
      viewBox={`0 0 ${l.width} ${l.height}`}
      width={l.width}
      height={l.height}
      style={{ "--dg-w": `${l.width}px` } as React.CSSProperties}
      role="img"
    >
      <defs>
        <marker id={arrow} viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto-start-reverse">
          <path className="dg-arrowhead" d="M1.5 1.5 8.5 5 1.5 8.5" />
        </marker>
        <marker id={`${arrow}-on`} viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto-start-reverse">
          <path className="dg-arrowhead on" d="M1.5 1.5 8.5 5 1.5 8.5" />
        </marker>
        <radialGradient id={`${arrow}-glow`}>
          <stop offset="0%" stopColor="var(--pink)" stopOpacity="0.9" />
          <stop offset="100%" stopColor="var(--pink)" stopOpacity="0" />
        </radialGradient>
      </defs>

      {l.lifelines.map((ll, i) => (
        <line key={i} className="dg-lifeline" x1={ll.x} y1={ll.y1} x2={ll.x} y2={ll.y2} />
      ))}

      {l.hub && (
        <g className={`dg-hub ${play ? "" : "dg-in"}`} style={play ? undefined : delay(l.boxes.length)}>
          <path d={`M${l.hub.x} ${l.hub.y - 18}A11 11 0 1 1 ${l.hub.x - 11} ${l.hub.y - 7}`} markerEnd={`url(#${arrow})`} />
          <text x={l.hub.x} y={l.hub.y + 16} textAnchor="middle" dominantBaseline="central">
            repeats
          </text>
        </g>
      )}

      {l.links.map((k, i) => {
        const state = linkState(i);
        return (
          <g key={i} className={`dg-link ${play ? state : "dg-in"}`} style={play ? undefined : delay(k.order)}>
            <path
              key={state === "pl-active" ? `on-${play!.tick}` : "off"}
              className={`dg-edge ${k.dashed ? "dashed" : ""}`}
              d={k.d}
              markerEnd={`url(#${state === "pl-active" ? `${arrow}-on` : arrow})`}
              pathLength={1}
              style={play ? (state === "pl-active" ? { animationDuration: `${play.hopMs * 0.55}ms` } : { animation: "none" }) : delay(k.order)}
            />
            {k.badge && (
              <g className="dg-badge">
                <circle cx={k.badge.x} cy={k.badge.y} r={9} />
                <text x={k.badge.x} y={k.badge.y} textAnchor="middle" dominantBaseline="central">
                  {k.badge.n}
                </text>
              </g>
            )}
            {k.label && (
              <g className="dg-label-g">
                {k.label.pill && <rect className="dg-label-bg" x={k.label.x - k.label.w / 2} y={k.label.y - k.label.h / 2} width={k.label.w} height={k.label.h} rx={k.label.h / 2} />}
                <Lines className="dg-label" lines={k.label.lines} x={k.label.x} y={k.label.y} line={EDGE_TEXT.line} />
              </g>
            )}
          </g>
        );
      })}

      {l.boxes.map((b) => {
        const textX = b.num ? b.x + 13 : b.x;
        const state = nodeState(b.id);
        return (
          <g key={b.id} className={`dg-node ${b.role} ${play ? state : "dg-in"}`} style={play ? undefined : delay(b.order)}>
            {state === "pl-active" && (
              <rect key={`halo-${play!.tick}`} className="dg-halo" x={b.x - b.w / 2 - 5} y={b.y - b.h / 2 - 5} width={b.w + 10} height={b.h + 10} rx={15} />
            )}
            <rect x={b.x - b.w / 2} y={b.y - b.h / 2} width={b.w} height={b.h} rx={b.role === "actor" ? 9 : 11} />
            {b.num !== undefined && (
              <g className="dg-num">
                <circle cx={b.x - b.w / 2 + 19} cy={b.y} r={9.5} />
                <text x={b.x - b.w / 2 + 19} y={b.y} textAnchor="middle" dominantBaseline="central">
                  {b.num}
                </text>
              </g>
            )}
            <Lines className="dg-text" lines={b.lines} x={textX} y={b.y} line={NODE_TEXT.line} />
          </g>
        );
      })}

      {/* the traveller: a glowing star carried along the current hop */}
      {hop !== null && play && <Runner key={`run-${play.tick}`} d={l.links[hop].d} ms={play.hopMs * 0.55} glow={`url(#${arrow}-glow)`} />}
    </svg>
  );
}

/** A star that travels a path once. SMIL clocks start at page load, so it's started by hand on mount. */
function Runner({ d, ms, glow }: { d: string; ms: number; glow: string }) {
  const anim = useRef<SVGAnimateMotionElement>(null);
  useEffect(() => {
    try {
      anim.current?.beginElement();
    } catch {
      /* jsdom has no SMIL */
    }
  }, []);
  return (
    <g className="dg-runner">
      <circle r="11" fill={glow} />
      <path d="M0-6.5c.4 3.3 2.8 5.8 6.5 6.5-3.7.7-6.1 3.2-6.5 6.5-.4-3.3-2.8-5.8-6.5-6.5 3.7-.7 6.1-3.2 6.5-6.5Z" className="dg-runner-star" />
      <animateMotion ref={anim} begin="indefinite" dur={`${ms}ms`} fill="freeze" path={d} calcMode="spline" keyPoints="0;1" keyTimes="0;1" keySplines="0.4 0 0.2 1" />
    </g>
  );
}

/** Text widths are measured with the app's font, so wait for it before laying out. */
function useFontsReady() {
  const [ready, setReady] = useState(() => !document.fonts || document.fonts.status === "loaded");
  useEffect(() => {
    if (!ready) document.fonts.ready.then(() => setReady(true));
  }, [ready]);
  return ready;
}

const SPEEDS = [0.75, 1, 1.5];
const BASE_HOP_MS = 2000;

/** Step-through playback of a diagram's frames. at = -1 means "not playing, show it all". */
function usePlayer(frames: Frame[]) {
  // Dev preview: ?dgplay=<frame> opens every diagram at that step.
  const [at, setAt] = useState(() => {
    const demo = import.meta.env.DEV ? new URLSearchParams(location.search).get("dgplay") : null;
    return demo === null ? -1 : Number(demo);
  });
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [tick, setTick] = useState(0);
  const hopMs = BASE_HOP_MS / speed;
  const timer = useRef<number | undefined>(undefined);

  const go = useCallback(
    (i: number) => {
      setAt(Math.max(0, Math.min(frames.length - 1, i)));
      setTick((t) => t + 1);
    },
    [frames.length],
  );

  useEffect(() => {
    if (!playing) return;
    timer.current = window.setTimeout(() => {
      if (at >= frames.length - 1) setPlaying(false);
      else go(at + 1);
    }, hopMs);
    return () => clearTimeout(timer.current);
  }, [playing, at, hopMs, frames.length, go]);

  const toggle = () => {
    if (playing) return setPlaying(false);
    if (at < 0 || at >= frames.length - 1) go(0);
    setPlaying(true);
  };
  const stop = () => {
    setPlaying(false);
    setAt(-1);
  };
  const step = (d: number) => {
    setPlaying(false);
    go((at < 0 ? -1 : at) + d);
  };
  const seek = (i: number) => {
    setPlaying(false);
    go(i);
  };
  const cycleSpeed = () => setSpeed((s) => SPEEDS[(SPEEDS.indexOf(s) + 1) % SPEEDS.length]);

  return { at, playing, speed, tick, hopMs, toggle, stop, step, seek, cycleSpeed };
}

type Player = ReturnType<typeof usePlayer>;

function Controls({ p, frames }: { p: Player; frames: Frame[] }) {
  const active = p.at >= 0;
  const done = active && !p.playing && p.at === frames.length - 1;
  return (
    <div className={`dg-player ${active ? "on" : ""}`}>
      <div className="dg-player-row">
        <button className="dg-play" onClick={p.toggle} aria-label={p.playing ? "Pause" : "Play the flow"} title={p.playing ? "Pause (Space)" : "Play the flow (Space)"}>
          {p.playing ? <PauseIcon size={14} /> : <PlayIcon size={14} />}
          {!active && <span>Play the flow</span>}
        </button>
        {active && (
          <>
            <button className="dg-ctl" onClick={() => p.step(-1)} disabled={p.at <= 0} aria-label="Previous step" title="Previous step">
              ‹
            </button>
            <div className="dg-scrub" role="group" aria-label="Steps">
              {frames.map((f, i) => (
                <button key={i} className={`${i === p.at ? "on" : ""} ${i < p.at ? "done" : ""}`} onClick={() => p.seek(i)} title={f.caption} aria-label={`Step ${i + 1}: ${f.caption}`} />
              ))}
            </div>
            <button className="dg-ctl" onClick={() => p.step(1)} disabled={p.at >= frames.length - 1} aria-label="Next step" title="Next step">
              ›
            </button>
            <button className="dg-ctl speed" onClick={p.cycleSpeed} title="Playback speed">
              {p.speed}×
            </button>
            <button className="dg-ctl" onClick={p.stop} title="Show the whole diagram" aria-label="Show the whole diagram">
              <RefreshIcon size={13} />
            </button>
          </>
        )}
      </div>
      {active && (
        <div className="dg-caption" key={p.at} aria-live="polite">
          <span className="dg-caption-n">{p.at + 1}/{frames.length}</span>
          <span>{frames[p.at].caption}</span>
          {done && <Sparkle size={11} tone="pink" className="kw-pop" />}
        </div>
      )}
    </div>
  );
}

/** A lesson diagram drawn as an SVG figure that can be played step by step, with a full-size view. */
export default function Diagram({ spec, caption }: { spec: DiagramSpec; caption?: string }) {
  const fonts = useFontsReady();
  const l = useMemo(() => (fonts ? layout(spec, measure) : null), [spec, fonts]);
  const frames = useMemo(() => (l ? playFrames(spec, l) : []), [spec, l]);
  const p = usePlayer(frames);
  const [zoomed, setZoomed] = useState(false);
  const [scale, setScale] = useState(1.5);
  const arrow = `dg-arrow-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;

  const view = useMemo<PlayView | null>(() => {
    if (p.at < 0 || !frames[p.at]) return null;
    const seen = seenBy(frames, p.at);
    return { frame: frames[p.at], seenNodes: seen.nodes, seenLinks: seen.links, tick: p.tick, hopMs: p.hopMs };
  }, [p.at, p.tick, p.hopMs, frames]);

  if (!spec.nodes.length) return null;
  // A tree has no order to play through.
  const canPlay = frames.length > 1 && spec.kind !== "tree";

  const onKey = (e: React.KeyboardEvent) => {
    if (!canPlay || (e.target as HTMLElement).closest("input, textarea")) return;
    if (e.key === " ") {
      e.preventDefault();
      p.toggle();
    }
  };

  return (
    <figure className={`diagram kind-${spec.kind} ${view ? "is-playing" : ""}`} aria-label={caption ?? `${KIND_LABEL[spec.kind] ?? "Diagram"} diagram`} tabIndex={-1} onKeyDown={onKey}>
      <div className="diagram-head">
        <span className="diagram-chip">
          <KindGlyph kind={spec.kind} />
          {KIND_LABEL[spec.kind] ?? "Diagram"}
        </span>
        <span className="diagram-hint">{KIND_HINT[spec.kind]}</span>
        {l && (
          <button className="diagram-zoom" title="View larger" aria-label="View larger" onClick={() => setZoomed(true)}>
            <ExpandIcon size={14} />
          </button>
        )}
      </div>
      {l ? (
        <div className="diagram-svg">
          <Drawing l={l} arrow={arrow} play={view} />
        </div>
      ) : (
        <div className="diagram-loading">
          <span />
          <span />
          <span />
        </div>
      )}
      {caption && <figcaption>{caption}</figcaption>}
      {l && canPlay && <Controls p={p} frames={frames} />}

      {zoomed && l && (
        <div className="diagram-modal" onClick={() => setZoomed(false)} onKeyDown={onKey}>
          <div className="diagram-modal-bar" onClick={(e) => e.stopPropagation()}>
            <span className="diagram-kind">{KIND_LABEL[spec.kind] ?? "Diagram"}</span>
            <div className="diagram-modal-tools">
              <button className="btn small ghost" onClick={() => setScale((s) => Math.max(0.75, s - 0.25))} aria-label="Smaller">
                −
              </button>
              <span className="tiny muted">{Math.round(scale * 100)}%</span>
              <button className="btn small ghost" onClick={() => setScale((s) => Math.min(3, s + 0.25))} aria-label="Larger">
                +
              </button>
              <button className="icon-btn" title="Close" onClick={() => setZoomed(false)}>
                <CloseIcon size={16} />
              </button>
            </div>
          </div>
          <div className="diagram-modal-body" onClick={(e) => e.stopPropagation()}>
            <div className="diagram-svg big" style={{ width: l.width * scale }}>
              <Drawing l={l} arrow={`${arrow}-big`} play={view} />
            </div>
          </div>
          {canPlay && (
            <div className="diagram-modal-player" onClick={(e) => e.stopPropagation()}>
              <Controls p={p} frames={frames} />
            </div>
          )}
        </div>
      )}
    </figure>
  );
}
