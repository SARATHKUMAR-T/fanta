// Lays out a lesson diagram (nodes and edges) as boxes and paths for an SVG.
// Each kind gets the shape that explains it best: a top-down flow, a tree with
// elbow connectors, a ring for a cycle, and lanes with numbered messages for a
// sequence. Pure geometry, so it can be tested without a browser.
import type { DiagramSpec } from "../api";

/** Width of a string drawn at the given size and weight. */
export type Measure = (text: string, size: number, weight: number) => number;

export type Role = "plain" | "start" | "end" | "root" | "actor";

export type Box = {
  id: string;
  lines: string[];
  /** Centre. */
  x: number;
  y: number;
  w: number;
  h: number;
  role: Role;
  /** A step number drawn in the box, for a straight-line process. */
  num?: number;
  /** Position in reading order, for the staggered entrance. */
  order: number;
};

export type Label = { x: number; y: number; lines: string[]; w: number; h: number; pill: boolean };

export type Link = {
  d: string;
  label?: Label;
  dashed?: boolean;
  order: number;
  badge?: { x: number; y: number; n: number };
  /** The edge it draws, so playback can say what happens on it. */
  from?: string;
  to?: string;
  text?: string;
};

export type Layout = {
  width: number;
  height: number;
  boxes: Box[];
  links: Link[];
  lifelines: { x: number; y1: number; y2: number }[];
  /** The middle of a cycle, where "repeats" goes. */
  hub?: { x: number; y: number };
};

const PAD = 14;
export const NODE_TEXT = { size: 13, weight: 650, line: 17 };
export const EDGE_TEXT = { size: 11.5, weight: 700, line: 14 };
const NODE_PAD_X = 16;
const NODE_PAD_Y = 10;
const BADGE = 26;

/** Greedy word wrap, at most `maxLines` lines; overflow ends in an ellipsis. */
export function wrap(text: string, max: number, width: (s: string) => number, maxLines = 3): string[] {
  const words = text.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (!cur || width(next) <= max) cur = next;
    else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  let last = `${kept[maxLines - 1]} ${lines[maxLines]}`;
  while (last.length > 1 && width(`${last}…`) > max) last = last.slice(0, -1);
  kept[maxLines - 1] = `${last.trimEnd()}…`;
  return kept;
}

/** Edge labels that say nothing about what happens (older lessons have plenty). */
const FILLER = new Set(["next", "then", "leads to", "goes to", "to", "and", "apply", "becomes", "step", "flow", "->", "→", "continue", "proceed"]);

/**
 * Drops duplicate nodes, edges that point at nodes that don't exist, and labels
 * that add nothing: filler words, or the same word on every edge of a tree.
 */
export function clean(spec: DiagramSpec, selfLoops = false) {
  const seen = new Set<string>();
  const nodes = spec.nodes.filter((n) => n.id && !seen.has(n.id) && !!seen.add(n.id));
  let edges = spec.edges
    .filter((e) => seen.has(e.from) && seen.has(e.to) && (selfLoops || e.from !== e.to))
    .map((e) => ({ ...e, label: FILLER.has((e.label ?? "").trim().toLowerCase()) ? "" : e.label ?? "" }));
  if (spec.kind === "tree" && edges.length > 1) {
    const first = edges[0].label.trim().toLowerCase();
    if (edges.every((e) => e.label.trim().toLowerCase() === first)) edges = edges.map((e) => ({ ...e, label: "" }));
  }
  return { nodes, edges };
}

function box(id: string, label: string, max: number, m: Measure, role: Role, num?: number): Box {
  const t = NODE_TEXT;
  const width = (s: string) => m(s, t.size, t.weight);
  const lines = wrap(label || id, max, width);
  const textW = Math.max(...lines.map(width));
  const w = Math.ceil(Math.max(textW + NODE_PAD_X * 2 + (num ? BADGE : 0), 84));
  return { id, lines, x: 0, y: 0, w, h: lines.length * t.line + NODE_PAD_Y * 2, role, num, order: 0 };
}

function edgeLabel(text: string, x: number, y: number, max: number, m: Measure, pill = true, maxLines = 2): Label | undefined {
  if (!text.trim()) return undefined;
  const t = EDGE_TEXT;
  const width = (s: string) => m(s, t.size, t.weight);
  const lines = wrap(text, max, width, maxLines);
  return { x, y, lines, w: Math.ceil(Math.max(...lines.map(width)) + 14), h: lines.length * t.line + 6, pill };
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

/** Rounded elbow from (sx, sy) down to (tx, ty), turning at `midY`. */
function elbow(sx: number, sy: number, tx: number, ty: number, midY: number) {
  if (Math.abs(tx - sx) < 1) return `M${sx} ${sy}V${ty}`;
  const r = Math.min(8, Math.abs(tx - sx) / 2, (ty - sy) / 2);
  const dir = Math.sign(tx - sx);
  return `M${sx} ${sy}V${midY - r}Q${sx} ${midY} ${sx + dir * r} ${midY}H${tx - dir * r}Q${tx} ${midY} ${tx} ${midY + r}V${ty}`;
}

/** Layers top to bottom: a process, or a tree. Edges that loop back are drawn round the side. */
function layered(spec: DiagramSpec, m: Measure): Layout {
  const { nodes, edges } = clean(spec);
  const n = nodes.length;
  const idx = new Map(nodes.map((v, i) => [v.id, i]));
  const src = edges.map((e) => idx.get(e.from)!);
  const dst = edges.map((e) => idx.get(e.to)!);
  const indeg = nodes.map((_, i) => dst.filter((t) => t === i).length);

  // Find edges that close a loop, starting from the nodes nothing points to.
  const state = new Array(n).fill(0);
  const back = new Set<number>();
  const dfs = (v: number) => {
    state[v] = 1;
    edges.forEach((_, k) => {
      if (src[k] !== v) return;
      if (state[dst[k]] === 1) back.add(k);
      else if (state[dst[k]] === 0) dfs(dst[k]);
    });
    state[v] = 2;
  };
  [...nodes.keys()].sort((a, b) => Number(indeg[a] > 0) - Number(indeg[b] > 0) || a - b).forEach((v) => state[v] === 0 && dfs(v));
  const fwd = edges.map((_, k) => k).filter((k) => !back.has(k));

  // Rank = longest path from a start, so every forward edge points down.
  const rank = new Array(n).fill(0);
  for (let pass = 0; pass < n; pass++) {
    let changed = false;
    for (const k of fwd)
      if (rank[dst[k]] < rank[src[k]] + 1) {
        rank[dst[k]] = rank[src[k]] + 1;
        changed = true;
      }
    if (!changed) break;
  }
  const depth = Math.max(0, ...rank) + 1;
  const layers: number[][] = Array.from({ length: depth }, () => []);
  nodes.forEach((_, i) => layers[rank[i]].push(i));

  const tree = spec.kind === "tree";
  const linear = !tree && layers.every((l) => l.length === 1) && n > 1;
  const sinks = new Set(nodes.map((_, i) => i).filter((i) => !fwd.some((k) => src[k] === i)));
  const boxes = nodes.map((v, i) => {
    const role: Role = tree ? (rank[i] === 0 ? "root" : "plain") : rank[i] === 0 ? "start" : sinks.has(i) && n > 1 ? "end" : "plain";
    return box(v.id, v.label, 150, m, role, linear ? rank[i] + 1 : undefined);
  });

  const parents = (i: number) => fwd.filter((k) => dst[k] === i).map((k) => src[k]);
  const children = (i: number) => fwd.filter((k) => src[k] === i).map((k) => dst[k]);

  // Order within a layer by where the parents sit, so lines cross less.
  for (let sweep = 0; sweep < 2; sweep++)
    for (let r = 1; r < depth; r++) {
      const prev = layers[r - 1];
      const key = (i: number) => {
        const ps = parents(i).filter((p) => rank[p] === r - 1);
        return ps.length ? mean(ps.map((p) => prev.indexOf(p))) : layers[r].indexOf(i);
      };
      layers[r] = [...layers[r]].sort((a, b) => key(a) - key(b));
    }

  // Horizontal: pack each layer, nudged towards its parents (down) then its children (up).
  const GAP_X = 18;
  const x = new Array(n).fill(0);
  const place = (layer: number[], target: (i: number) => number | undefined) => {
    const pos: number[] = [];
    layer.forEach((v, j) => {
      const want = target(v) ?? (j ? pos[j - 1] + (boxes[layer[j - 1]].w + boxes[v].w) / 2 + GAP_X : 0);
      pos.push(j ? Math.max(want, pos[j - 1] + (boxes[layer[j - 1]].w + boxes[v].w) / 2 + GAP_X) : want);
    });
    const wanted = layer.map((v, j) => (target(v) ?? pos[j]) - pos[j]);
    const shift = mean(wanted);
    layer.forEach((v, j) => (x[v] = pos[j] + shift));
  };
  layers.forEach((layer, r) => {
    if (r === 0) place(layer, () => undefined);
    else
      place(layer, (i) => {
        const ps = parents(i).filter((p) => rank[p] < r);
        return ps.length ? mean(ps.map((p) => x[p])) : undefined;
      });
  });
  for (let r = depth - 2; r >= 0; r--)
    place(layers[r], (i) => {
      const cs = children(i).filter((c) => rank[c] === r + 1);
      return cs.length ? mean(cs.map((c) => x[c])) : x[i];
    });

  // Vertical: room between layers for any edge labels landing there.
  const y = new Array(n).fill(0);
  const labelled = (r: number) => fwd.some((k) => rank[dst[k]] === r && edges[k].label.trim());
  let top = PAD;
  layers.forEach((layer, r) => {
    if (r) top += labelled(r) ? 58 : 38;
    const h = Math.max(...layer.map((v) => boxes[v].h));
    layer.forEach((v) => (y[v] = top + h / 2));
    top += h;
  });

  let order = 0;
  layers.forEach((layer) => layer.forEach((v) => (boxes[v].order = order++)));
  const left = Math.min(...nodes.map((_, i) => x[i] - boxes[i].w / 2));
  boxes.forEach((b, i) => {
    b.x = x[i] - left + PAD;
    b.y = y[i];
  });
  let right = Math.max(...boxes.map((b) => b.x + b.w / 2));

  const links: Link[] = [];
  for (const k of fwd) {
    const s = boxes[src[k]];
    const t = boxes[dst[k]];
    const [sx, sy, tx, ty] = [s.x, s.y + s.h / 2, t.x, t.y - t.h / 2];
    let d: string;
    let lx = (sx + tx) / 2;
    let ly = (sy + ty) / 2;
    if (tree) {
      const midY = sy + Math.min(18, (ty - sy) / 2);
      d = elbow(sx, sy, tx, ty, midY);
      [lx, ly] = [tx, (midY + ty) / 2];
    } else if (Math.abs(tx - sx) < 1) d = `M${sx} ${sy}V${ty}`;
    else {
      const c = (ty - sy) / 2;
      d = `M${sx} ${sy}C${sx} ${sy + c} ${tx} ${ty - c} ${tx} ${ty}`;
    }
    links.push({ d, label: edgeLabel(edges[k].label, lx, ly, 120, m), order: Math.max(s.order, t.order), from: s.id, to: t.id, text: edges[k].label });
  }
  const loopX = right + 30;
  for (const k of back) {
    const s = boxes[src[k]];
    const t = boxes[dst[k]];
    const [x0, y0, x1, y1] = [s.x + s.w / 2, s.y, t.x + t.w / 2, t.y];
    const d = `M${x0} ${y0}C${loopX} ${y0} ${loopX} ${y1} ${x1} ${y1}`;
    const label = edgeLabel(edges[k].label, (x0 + x1 + 6 * loopX) / 8, (y0 + y1) / 2, 90, m);
    links.push({ d, label, dashed: true, order: n, from: s.id, to: t.id, text: edges[k].label });
  }
  if (back.size) right = Math.max(loopX, ...links.filter((l) => l.dashed && l.label).map((l) => l.label!.x + l.label!.w / 2));

  return { width: Math.ceil(right + PAD), height: Math.ceil(top + PAD), boxes, links, lifelines: [] };
}

/** Where the ray from a box's centre towards (px, py) leaves the box, plus a margin. */
function exitPoint(b: Box, px: number, py: number, margin = 4): [number, number] {
  const dx = px - b.x;
  const dy = py - b.y;
  const t = Math.min((b.w / 2 + margin) / Math.abs(dx || 1e-9), (b.h / 2 + margin) / Math.abs(dy || 1e-9));
  return [b.x + dx * t, b.y + dy * t];
}

function inside(b: Box, px: number, py: number, margin: number) {
  return Math.abs(px - b.x) <= b.w / 2 + margin && Math.abs(py - b.y) <= b.h / 2 + margin;
}

/** Steps round a ring, clockwise from the top, joined by arcs. */
function ring(spec: DiagramSpec, m: Measure): Layout {
  const { nodes, edges } = clean(spec);
  // Seat the nodes in the order the loop visits them.
  const seq: string[] = [];
  let cur: string | undefined = nodes[0].id;
  while (cur && !seq.includes(cur)) {
    seq.push(cur);
    cur = edges.find((e) => e.from === cur && !seq.includes(e.to))?.to;
  }
  nodes.forEach((v) => !seq.includes(v.id) && seq.push(v.id));
  const label = new Map(nodes.map((v) => [v.id, v.label]));
  const n = seq.length;
  const boxes = seq.map((id, i) => ({ ...box(id, label.get(id) ?? id, 112, m, i === 0 ? "start" : "plain", i + 1), order: i }));

  const maxW = Math.max(...boxes.map((b) => b.w));
  const maxH = Math.max(...boxes.map((b) => b.h));
  const rx = Math.max(84, (maxW + 22) / (2 * Math.sin(Math.PI / n)));
  const ry = Math.max(maxH + 30, rx * 0.72);
  const cx = PAD + maxW / 2 + rx;
  const cy = PAD + maxH / 2 + ry;
  const angle = (i: number) => -Math.PI / 2 + (2 * Math.PI * i) / n;
  boxes.forEach((b, i) => {
    b.x = cx + rx * Math.cos(angle(i));
    b.y = cy + ry * Math.sin(angle(i));
  });

  const at = new Map(seq.map((id, i) => [id, i]));
  const links: Link[] = edges.map((e) => {
    const i = at.get(e.from)!;
    const j = at.get(e.to)!;
    const s = boxes[i];
    const t = boxes[j];
    const step = (j - i + n) % n;
    if (step === 1 || step === n - 1) {
      // Follow the ellipse from one box to the next, leaving a gap at each end.
      const dir = step === 1 ? 1 : -1;
      const from = angle(i);
      const span = (2 * Math.PI) / n;
      const pts: [number, number][] = [];
      for (let q = 0; q <= 48; q++) {
        const a = from + (dir * span * q) / 48;
        const p: [number, number] = [cx + rx * Math.cos(a), cy + ry * Math.sin(a)];
        if (!inside(s, p[0], p[1], 7) && !inside(t, p[0], p[1], 7)) pts.push(p);
      }
      if (pts.length > 1) {
        const d = `M${pts.map(([px, py]) => `${px.toFixed(1)} ${py.toFixed(1)}`).join("L")}`;
        const [lx, ly] = pts[Math.floor(pts.length / 2)];
        return { d, label: edgeLabel(e.label, lx, ly, 90, m), order: i, from: e.from, to: e.to, text: e.label };
      }
    }
    const [x0, y0] = exitPoint(s, t.x, t.y);
    const [x1, y1] = exitPoint(t, s.x, s.y, 7);
    return { d: `M${x0} ${y0}L${x1} ${y1}`, label: edgeLabel(e.label, (x0 + x1) / 2, (y0 + y1) / 2, 90, m), order: i, from: e.from, to: e.to, text: e.label };
  });

  return {
    width: Math.ceil(cx + rx + maxW / 2 + PAD),
    height: Math.ceil(cy + ry + maxH / 2 + PAD),
    boxes,
    links,
    lifelines: [],
    hub: { x: cx, y: cy },
  };
}

/** Parties side by side, with numbered messages passing between their lifelines, top to bottom. */
function lanes(spec: DiagramSpec, m: Measure): Layout {
  const { nodes, edges } = clean(spec, true);
  const actors = nodes.map((v, i) => ({ ...box(v.id, v.label, 112, m, "actor"), order: i }));
  const maxW = Math.max(...actors.map((b) => b.w));
  const headH = Math.max(...actors.map((b) => b.h));
  const lane = new Map(nodes.map((v, i) => [v.id, i]));
  const t = EDGE_TEXT;
  const width = (s: string) => m(s, t.size, t.weight);
  // Wide enough that the longest message between neighbours fits on two lines.
  const longest = Math.max(0, ...edges.filter((e) => Math.abs(lane.get(e.from)! - lane.get(e.to)!) === 1).map((e) => width(e.label)));
  const spacing = Math.max(maxW + 18, 96, Math.min(longest / 3 + 40, 190));

  actors.forEach((b, i) => {
    b.x = PAD + maxW / 2 + i * spacing;
    b.y = PAD + headH / 2;
  });
  let y = PAD + headH + 22;
  let right = actors[actors.length - 1].x + maxW / 2;
  const links: Link[] = edges.map((e, k) => {
    const s = actors[lane.get(e.from)!];
    const d = actors[lane.get(e.to)!];
    if (s === d) {
      const label = edgeLabel(e.label, 0, 0, 120, m, false);
      const lh = label?.h ?? 0;
      const top = y + 4;
      const path = `M${s.x + 9} ${top}H${s.x + 34}Q${s.x + 42} ${top} ${s.x + 42} ${top + 8}V${top + 14}Q${s.x + 42} ${top + 22} ${s.x + 34} ${top + 22}H${s.x + 10}`;
      if (label) {
        label.x = s.x + 50 + label.w / 2;
        label.y = top + 11;
        right = Math.max(right, label.x + label.w / 2);
      }
      y += Math.max(lh, 22) + 22;
      return { d: path, label, order: actors.length + k, badge: { x: s.x, y: top, n: k + 1 }, from: e.from, to: e.to, text: e.label };
    }
    const dir = Math.sign(d.x - s.x);
    const label = edgeLabel(e.label, (s.x + d.x) / 2, 0, Math.abs(d.x - s.x) - 26, m, false, 3);
    const lh = label ? label.h : 0;
    const arrowY = y + lh + 6;
    if (label) label.y = y + lh / 2;
    y = arrowY + 22;
    return { d: `M${s.x + dir * 10} ${arrowY}H${d.x - dir * 2}`, label, order: actors.length + k, badge: { x: s.x, y: arrowY, n: k + 1 }, from: e.from, to: e.to, text: e.label };
  });
  const bottom = y;
  return {
    width: Math.ceil(right + PAD),
    height: Math.ceil(bottom + PAD),
    boxes: actors,
    links,
    lifelines: actors.map((b) => ({ x: b.x, y1: b.y + b.h / 2, y2: bottom - 6 })),
  };
}

/**
 * A tree as an outline: each child indented under its parent, joined by a trunk
 * line. Used when the top-down tree would be too wide to read in the panel.
 */
function outline(spec: DiagramSpec, m: Measure): Layout {
  const { nodes, edges } = clean(spec);
  const ids = nodes.map((v) => v.id);
  const label = new Map(nodes.map((v) => [v.id, v.label]));
  const kids = new Map(ids.map((id) => [id, edges.filter((e) => e.from === id).map((e) => e.to)]));
  const hasParent = new Set(edges.map((e) => e.to));
  const order: { id: string; depth: number; parent?: string }[] = [];
  const visit = (id: string, depth: number, parent?: string) => {
    if (order.some((o) => o.id === id)) return;
    order.push({ id, depth, parent });
    kids.get(id)!.forEach((c) => visit(c, depth + 1, id));
  };
  ids.filter((id) => !hasParent.has(id)).forEach((id) => visit(id, 0));
  ids.forEach((id) => visit(id, 0)); // anything only reachable through a loop

  const INDENT = 30;
  const GAP = 10;
  const boxes: Box[] = [];
  const links: Link[] = [];
  let y = PAD;
  let right = 0;
  const at = new Map<string, Box>();
  order.forEach((o, i) => {
    const b = { ...box(o.id, label.get(o.id) ?? o.id, 200, m, o.depth === 0 ? "root" : "plain"), order: i };
    b.x = PAD + o.depth * INDENT + b.w / 2;
    b.y = y + b.h / 2;
    y += b.h + GAP;
    boxes.push(b);
    at.set(o.id, b);
    right = Math.max(right, b.x + b.w / 2);
    if (o.parent) {
      const p = at.get(o.parent)!;
      const tx = p.x - p.w / 2 + 14;
      const r = 7;
      const d = `M${tx} ${p.y + p.h / 2}V${b.y - r}Q${tx} ${b.y} ${tx + r} ${b.y}H${b.x - b.w / 2 - 1}`;
      const text = edges.find((e) => e.from === o.parent && e.to === o.id)?.label ?? "";
      const lab = edgeLabel(text, 0, b.y, 130, m, false);
      if (lab) {
        lab.x = b.x + b.w / 2 + 10 + lab.w / 2;
        right = Math.max(right, lab.x + lab.w / 2);
      }
      links.push({ d, label: lab, order: i, from: o.parent, to: o.id, text });
    }
  });
  return { width: Math.ceil(right + PAD), height: Math.ceil(y - GAP + PAD), boxes, links, lifelines: [] };
}

/** Wider than this, a top-down tree is drawn as an outline instead. */
const TREE_MAX_W = 440;

export function layout(spec: DiagramSpec, m: Measure): Layout | null {
  const { nodes } = clean(spec);
  if (!nodes.length) return null;
  if (spec.kind === "sequence" && nodes.length >= 2) return lanes(spec, m);
  if (spec.kind === "cycle" && nodes.length >= 3) return ring(spec, m);
  const l = layered(spec, m);
  if (spec.kind === "tree" && l.width > TREE_MAX_W && nodes.length > 3) return outline(spec, m);
  return l;
}
