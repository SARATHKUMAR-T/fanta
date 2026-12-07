// Turns a laid-out diagram into a step-by-step playback: where the flow starts,
// then each hop along an edge, with a sentence saying what happens. Pure, so it's testable.
import type { DiagramSpec } from "../api";
import type { Layout } from "./diagramLayout";

export type Frame = {
  /** Boxes lit up in this frame. */
  nodes: string[];
  /** Index into layout.links of the hop happening now. */
  link: number | null;
  caption: string;
};

const clean = (s: string | undefined) => (s ?? "").replace(/\s+/g, " ").trim();

export function playFrames(spec: DiagramSpec, l: Layout): Frame[] {
  const name = new Map(spec.nodes.map((n) => [n.id, clean(n.label) || n.id]));
  const label = (id?: string) => (id ? name.get(id) ?? id : "");
  const frames: Frame[] = [];

  // Hops in reading order; loops back (dashed) come after the main path.
  const hops = l.links
    .map((k, i) => ({ k, i }))
    .filter(({ k }) => k.from && k.to)
    .sort((a, b) => Number(!!a.k.dashed) - Number(!!b.k.dashed) || a.k.order - b.k.order || a.i - b.i);

  if (spec.kind === "sequence") {
    const actors = l.boxes.map((b) => b.id);
    frames.push({ nodes: actors, link: null, caption: `${actors.map(label).join(", ")} take part` });
  } else {
    const first = [...l.boxes].sort((a, b) => a.order - b.order)[0];
    if (first) {
      const caption =
        spec.kind === "tree" ? `It starts with ${label(first.id)}` : spec.kind === "cycle" ? `The loop starts at ${label(first.id)}` : `Start: ${label(first.id)}`;
      frames.push({ nodes: [first.id], link: null, caption });
    }
  }

  hops.forEach(({ k, i }, n) => {
    const what = clean(k.text);
    const route = k.from === k.to ? `${label(k.from)} (to itself)` : `${label(k.from)} → ${label(k.to)}`;
    const prefix = spec.kind === "sequence" ? `${n + 1}. ` : spec.kind === "tree" ? "" : k.dashed ? "Then back: " : "";
    const caption =
      spec.kind === "tree"
        ? `${label(k.from)} includes ${label(k.to)}${what ? ` (${what})` : ""}`
        : `${prefix}${route}${what ? `: ${what}` : ""}`;
    frames.push({ nodes: [k.from!, k.to!], link: i, caption });
  });

  if (spec.kind === "cycle" && hops.length) frames.push({ nodes: [], link: null, caption: "…and round it goes again" });
  return frames;
}

/** Everything that has appeared by `at`: boxes and links up to and including that frame. */
export function seenBy(frames: Frame[], at: number) {
  const nodes = new Set<string>();
  const links = new Set<number>();
  for (let i = 0; i <= at && i < frames.length; i++) {
    frames[i].nodes.forEach((n) => nodes.add(n));
    if (frames[i].link !== null) links.add(frames[i].link!);
  }
  return { nodes, links };
}
