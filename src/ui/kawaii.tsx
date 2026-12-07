// Little anime touches shared across the UI: sparkles, stars, sakura petals and
// one-shot "kira" bursts. Purely decorative: aria-hidden and pointer-events: none.
import { CSSProperties, useCallback, useRef, useState } from "react";
import "./kawaii.css";

type Tone = "gold" | "pink" | "accent" | "white";

/** A four-point anime sparkle (✦). */
export function Sparkle({ size = 12, tone = "gold", className = "", style }: { size?: number; tone?: Tone; className?: string; style?: CSSProperties }) {
  return (
    <svg className={`kw-sparkle tone-${tone} ${className}`} width={size} height={size} viewBox="0 0 24 24" style={style} aria-hidden>
      <path d="M12 0c.7 6.2 5.1 10.9 12 12-6.9 1.1-11.3 5.8-12 12-.7-6.2-5.1-10.9-12-12C6.9 10.9 11.3 6.2 12 0Z" />
    </svg>
  );
}

/** A soft rounded five-point star. */
export function Star({ size = 12, tone = "gold", className = "", style }: { size?: number; tone?: Tone; className?: string; style?: CSSProperties }) {
  return (
    <svg className={`kw-star tone-${tone} ${className}`} width={size} height={size} viewBox="0 0 24 24" style={style} aria-hidden>
      <path
        d="M12 2.6c.4 0 .8.2 1 .6l2.4 4.9 5.3.8c.9.1 1.3 1.2.6 1.9l-3.9 3.8.9 5.4c.2.9-.8 1.6-1.6 1.2L12 18.6l-4.8 2.6c-.8.4-1.8-.3-1.6-1.2l.9-5.4-3.9-3.8c-.7-.7-.3-1.8.6-1.9l5.3-.8L11 3.2c.2-.4.6-.6 1-.6Z"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function Petal({ style }: { style: CSSProperties }) {
  return (
    <svg className="kw-petal" width="14" height="14" viewBox="0 0 24 24" style={style} aria-hidden>
      <path d="M12 22C6 18 3 13 4.5 8.5 5.6 5 9 3.5 12 6c3-2.5 6.4-1 7.5 2.5C21 13 18 18 12 22Z" />
    </svg>
  );
}

// Hand-placed so the decorations frame the content rather than land on it.
const TWINKLE_SPOTS: { x: number; y: number; s: number; d: number; t: Tone; k: "sparkle" | "star" }[] = [
  { x: 8, y: 18, s: 14, d: 0, t: "gold", k: "sparkle" },
  { x: 88, y: 12, s: 10, d: 0.7, t: "pink", k: "sparkle" },
  { x: 92, y: 62, s: 12, d: 1.3, t: "accent", k: "star" },
  { x: 4, y: 70, s: 9, d: 1.9, t: "pink", k: "star" },
  { x: 74, y: 88, s: 8, d: 0.4, t: "gold", k: "sparkle" },
  { x: 22, y: 92, s: 10, d: 1.1, t: "accent", k: "sparkle" },
  { x: 50, y: 2, s: 8, d: 1.6, t: "gold", k: "star" },
  { x: 66, y: 30, s: 7, d: 2.2, t: "pink", k: "sparkle" },
];

/** Stars that twinkle around whatever they're placed in (parent must be position: relative). */
export function Twinkles({ count = 6, className = "" }: { count?: number; className?: string }) {
  return (
    <span className={`kw-layer ${className}`} aria-hidden>
      {TWINKLE_SPOTS.slice(0, count).map((p, i) => {
        const style = { left: `${p.x}%`, top: `${p.y}%`, animationDelay: `${p.d}s` };
        return p.k === "star" ? (
          <Star key={i} size={p.s} tone={p.t} className="kw-twinkle" style={style} />
        ) : (
          <Sparkle key={i} size={p.s} tone={p.t} className="kw-twinkle" style={style} />
        );
      })}
    </span>
  );
}

/** Sakura petals drifting down through the parent (parent must be position: relative; overflow: hidden). */
export function Petals({ count = 7, className = "" }: { count?: number; className?: string }) {
  return (
    <span className={`kw-layer kw-petals ${className}`} aria-hidden>
      {Array.from({ length: count }, (_, i) => (
        <Petal
          key={i}
          style={
            {
              left: `${(i * 37 + 9) % 100}%`,
              animationDelay: `${(i * 1.7) % 7}s`,
              animationDuration: `${7 + ((i * 13) % 5)}s`,
              "--sway": `${(i % 2 ? 1 : -1) * (18 + ((i * 7) % 20))}px`,
              "--spin": `${(i % 2 ? 1 : -1) * (200 + i * 40)}deg`,
              "--scale": `${0.7 + ((i * 3) % 5) / 10}`,
            } as CSSProperties
          }
        />
      ))}
    </span>
  );
}

const TONES: Tone[] = ["gold", "pink", "accent", "gold", "white"];

/** A one-shot "kira!" burst of sparkles flying outward from the parent's centre. */
export function Burst({ count = 8, spread = 34, big = false }: { count?: number; spread?: number; big?: boolean }) {
  return (
    <span className={`kw-burst ${big ? "big" : ""}`} aria-hidden>
      {Array.from({ length: count }, (_, i) => {
        const a = (i / count) * Math.PI * 2 + (i % 2) * 0.35;
        const r = spread * (0.7 + ((i * 7) % 5) / 10);
        const style = {
          "--dx": `${Math.cos(a) * r}px`,
          "--dy": `${Math.sin(a) * r}px`,
          "--rot": `${(i % 2 ? 1 : -1) * 120}deg`,
          animationDelay: `${(i % 3) * 0.03}s`,
        } as CSSProperties;
        const size = (big ? 12 : 8) + (i % 3) * 3;
        return i % 3 === 2 ? (
          <Star key={i} size={size} tone={TONES[i % TONES.length]} className="kw-particle" style={style} />
        ) : (
          <Sparkle key={i} size={size} tone={TONES[i % TONES.length]} className="kw-particle" style={style} />
        );
      })}
    </span>
  );
}

/** Fire a Burst on demand: render `bursts` inside a position: relative element and call `fire()`. */
export function useBurst(props?: { count?: number; spread?: number; big?: boolean }) {
  const [ids, setIds] = useState<number[]>([]);
  const next = useRef(0);
  const fire = useCallback(() => {
    const id = ++next.current;
    setIds((all) => [...all, id]);
    setTimeout(() => setIds((all) => all.filter((x) => x !== id)), 1000);
  }, []);
  const bursts = ids.map((id) => <Burst key={id} {...props} />);
  return [bursts, fire] as const;
}
