import { describe, expect, it } from "vitest";
import type { DiagramSpec } from "../api";
import { layout, Measure } from "./diagramLayout";
import { playFrames, seenBy } from "./diagramPlay";

const m: Measure = (s, size) => s.length * size * 0.55;

const spec = (kind: DiagramSpec["kind"], nodes: [string, string][], edges: [string, string, string?][]): DiagramSpec => ({
  kind,
  nodes: nodes.map(([id, label]) => ({ id, label })),
  edges: edges.map(([from, to, label = ""]) => ({ from, to, label })),
});

const last = <T,>(a: T[]) => a[a.length - 1];

describe("playFrames", () => {
  it("walks a flow from its start along each edge, in order", () => {
    const s = spec("flow", [["a", "Type URL"], ["b", "DNS lookup"], ["c", "Connect"]], [["a", "b", "ask"], ["b", "c"]]);
    const frames = playFrames(s, layout(s, m)!);
    expect(frames.map((f) => f.caption)).toEqual(["Start: Type URL", "Type URL → DNS lookup: ask", "DNS lookup → Connect"]);
    expect(frames[1].nodes).toEqual(["a", "b"]);
    expect(frames[1].link).not.toBeNull();
  });

  it("introduces every party of a sequence, then numbers the messages", () => {
    const s = spec("sequence", [["b", "Browser"], ["s", "Server"]], [["b", "s", "Hello"], ["s", "b", "Certificate"]]);
    const frames = playFrames(s, layout(s, m)!);
    expect(frames[0]).toMatchObject({ nodes: ["b", "s"], link: null, caption: "Browser, Server take part" });
    expect(frames.slice(1).map((f) => f.caption)).toEqual(["1. Browser → Server: Hello", "2. Server → Browser: Certificate"]);
  });

  it("plays a loop's way back after the main path and closes a cycle", () => {
    const flow = spec("flow", [["a", "Try"], ["b", "Check"]], [["a", "b"], ["b", "a", "retry"]]);
    expect(last(playFrames(flow, layout(flow, m)!)).caption).toBe("Then back: Check → Try: retry");
    const cycle = spec("cycle", [["a", "Encrypt"], ["b", "Send"], ["c", "Decrypt"]], [["a", "b"], ["b", "c"], ["c", "a"]]);
    expect(last(playFrames(cycle, layout(cycle, m)!)).caption).toBe("…and round it goes again");
  });

  it("reads a tree as what each part includes", () => {
    const s = spec("tree", [["k", "Key"], ["p", "Public part"]], [["k", "p"]]);
    expect(playFrames(s, layout(s, m)!).map((f) => f.caption)).toEqual(["It starts with Key", "Key includes Public part"]);
  });

  it("keeps everything already shown visible as playback goes on", () => {
    const s = spec("flow", [["a", "A"], ["b", "B"], ["c", "C"]], [["a", "b"], ["b", "c"]]);
    const frames = playFrames(s, layout(s, m)!);
    expect([...seenBy(frames, 0).nodes]).toEqual(["a"]);
    const all = seenBy(frames, frames.length - 1);
    expect([...all.nodes].sort()).toEqual(["a", "b", "c"]);
    expect(all.links.size).toBe(2);
  });
});
