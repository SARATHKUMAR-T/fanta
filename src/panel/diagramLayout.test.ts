import { describe, expect, it } from "vitest";
import type { DiagramSpec } from "../api";
import { Box, layout, Measure, wrap } from "./diagramLayout";

// A monospaced stand-in for the real font.
const m: Measure = (s, size) => s.length * size * 0.55;

const spec = (kind: DiagramSpec["kind"], nodes: [string, string][], edges: [string, string, string?][]): DiagramSpec => ({
  kind,
  nodes: nodes.map(([id, label]) => ({ id, label })),
  edges: edges.map(([from, to, label = ""]) => ({ from, to, label })),
});

const overlap = (a: Box, b: Box) => Math.abs(a.x - b.x) < (a.w + b.w) / 2 && Math.abs(a.y - b.y) < (a.h + b.h) / 2;
function expectNoOverlaps(boxes: Box[]) {
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(overlap(boxes[i], boxes[j]), `${boxes[i].id} / ${boxes[j].id}`).toBe(false);
}
function expectInside(l: NonNullable<ReturnType<typeof layout>>) {
  for (const b of l.boxes) {
    expect(b.x - b.w / 2).toBeGreaterThanOrEqual(0);
    expect(b.x + b.w / 2).toBeLessThanOrEqual(l.width);
    expect(b.y + b.h / 2).toBeLessThanOrEqual(l.height);
  }
}

describe("wrap", () => {
  it("breaks at word boundaries within the width", () => {
    expect(wrap("one two three four", 10 * 7.15, (s) => s.length * 7.15)).toEqual(["one two", "three four"]);
  });

  it("ends an overlong label in an ellipsis", () => {
    const lines = wrap("a b c d e f g h", 1, (s) => s.length, 2);
    expect(lines).toHaveLength(2);
    expect(lines[1].endsWith("…")).toBe(true);
  });
});

describe("layout", () => {
  it("draws nothing without nodes", () => {
    expect(layout(spec("flow", [], []), m)).toBeNull();
  });

  it("stacks a straight process top to bottom and numbers its steps", () => {
    const l = layout(spec("flow", [["a", "Start"], ["b", "Work"], ["c", "Done"]], [["a", "b"], ["b", "c"]]), m)!;
    const [a, b, c] = l.boxes;
    expect(a.y).toBeLessThan(b.y);
    expect(b.y).toBeLessThan(c.y);
    expect(a.x).toBeCloseTo(c.x);
    expect(l.boxes.map((x) => x.num)).toEqual([1, 2, 3]);
    expect([a.role, c.role]).toEqual(["start", "end"]);
    expect(l.links).toHaveLength(2);
  });

  it("puts branches side by side and keeps a merge below both", () => {
    const l = layout(spec("flow", [["a", "Check"], ["b", "Yes path"], ["c", "No path"], ["d", "Finish"]], [["a", "b", "yes"], ["a", "c", "no"], ["b", "d"], ["c", "d"]]), m)!;
    const [a, b, c, d] = l.boxes;
    expect(b.y).toBe(c.y);
    expect(d.y).toBeGreaterThan(b.y);
    expect(a.x).toBeGreaterThan(Math.min(b.x, c.x));
    expect(a.x).toBeLessThan(Math.max(b.x, c.x));
    expect(l.boxes.every((x) => x.num === undefined)).toBe(true);
    expect(l.links.filter((k) => k.label).map((k) => k.label!.lines[0])).toEqual(["yes", "no"]);
    expectNoOverlaps(l.boxes);
  });

  it("routes an edge that loops back round the side, dashed", () => {
    const l = layout(spec("flow", [["a", "Try"], ["b", "Test"], ["c", "Ship"]], [["a", "b"], ["b", "a", "fails"], ["b", "c"]]), m)!;
    expect(l.links.filter((k) => k.dashed)).toHaveLength(1);
    expect(l.boxes[0].y).toBeLessThan(l.boxes[1].y);
    expectInside(l);
  });

  it("hangs a tree's children under a filled root", () => {
    const kids: [string, string][] = ["b", "c", "d"].map((id) => [id, `Part ${id}`]);
    const l = layout(spec("tree", [["r", "Whole"], ...kids], kids.map(([id]) => ["r", id])), m)!;
    expect(l.boxes[0].role).toBe("root");
    const xs = l.boxes.slice(1).map((b) => b.x);
    expect(l.boxes[0].x).toBeCloseTo((Math.min(...xs) + Math.max(...xs)) / 2);
    expectNoOverlaps(l.boxes);
    expectInside(l);
  });

  it("draws a tree too wide for the panel as an indented outline", () => {
    const kids: [string, string][] = ["b", "c", "d", "e", "f", "g"].map((id) => [id, `Part ${id}`]);
    const l = layout(spec("tree", [["r", "Whole"], ...kids, ["h", "Detail"]], [...kids.map(([id]): [string, string] => ["r", id]), ["b", "h"]]), m)!;
    expect(l.width).toBeLessThanOrEqual(440);
    expect(l.boxes.map((b) => b.id)).toEqual(["r", "b", "h", "c", "d", "e", "f", "g"]);
    const left = (id: string) => { const b = l.boxes.find((x) => x.id === id)!; return b.x - b.w / 2; };
    expect(left("b")).toBeGreaterThan(left("r"));
    expect(left("h")).toBeGreaterThan(left("b"));
    expect(l.links).toHaveLength(7);
    expectNoOverlaps(l.boxes);
    expectInside(l);
  });

  it("drops filler edge labels, and a tree's labels when they're all the same", () => {
    const flow = layout(spec("flow", [["a", "A"], ["b", "B"], ["c", "C"]], [["a", "b", "Then"], ["b", "c", "sends key"]]), m)!;
    expect(flow.links.map((k) => k.label?.lines[0] ?? "")).toEqual(["", "sends key"]);
    const tree = layout(spec("tree", [["r", "R"], ["b", "B"], ["c", "C"]], [["r", "b", "contains"], ["r", "c", "contains"]]), m)!;
    expect(tree.links.every((k) => !k.label)).toBe(true);
  });

  it("seats a cycle round a ring in loop order", () => {
    const l = layout(spec("cycle", [["a", "Plan"], ["c", "Check"], ["b", "Do"]], [["a", "b"], ["b", "c"], ["c", "a"]]), m)!;
    expect(l.boxes.map((b) => b.id)).toEqual(["a", "b", "c"]);
    expect(l.hub).toBeDefined();
    expect(l.links).toHaveLength(3);
    expectNoOverlaps(l.boxes);
    expectInside(l);
  });

  it("gives a sequence a lane per party and a numbered row per message", () => {
    const l = layout(spec("sequence", [["u", "User"], ["s", "Server"], ["d", "Database"]], [["u", "s", "GET /x"], ["s", "d", "query"], ["d", "s", "rows"], ["s", "s", "render"], ["s", "u", "200 OK"]]), m)!;
    expect(l.lifelines).toHaveLength(3);
    expect(l.links.map((k) => k.badge!.n)).toEqual([1, 2, 3, 4, 5]);
    const ys = l.links.map((k) => k.badge!.y);
    expect([...ys].sort((p, q) => p - q)).toEqual(ys);
    expectInside(l);
  });

  it("ignores edges to unknown nodes and duplicate nodes", () => {
    const l = layout(spec("flow", [["a", "A"], ["a", "Again"], ["b", "B"]], [["a", "ghost"], ["a", "b"]]), m)!;
    expect(l.boxes).toHaveLength(2);
    expect(l.links).toHaveLength(1);
  });

  it("wraps long labels instead of making huge boxes", () => {
    const l = layout(spec("flow", [["a", "A really quite long label that goes on and on for a while"]], []), m)!;
    expect(l.boxes[0].lines.length).toBeGreaterThan(1);
    expect(l.boxes[0].lines.length).toBeLessThanOrEqual(3);
    expect(l.boxes[0].w).toBeLessThanOrEqual(150 + 32 + 1);
  });
});
