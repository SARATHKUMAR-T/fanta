import React, { useEffect, useRef, useState } from "react";
import { emit, listen } from "@tauri-apps/api/event";
import { api, friendlyTime, Lesson, LessonAnswer, LessonInfo, Level } from "../api";
import Character, { Mood } from "../companion/Character";
import { UI_EVENTS } from "../companion/useMood";
import { ArrowLeftIcon, ArrowRightIcon, BulbIcon, ChatIcon, CheckIcon, CloseIcon, GlobeIcon, PinIcon, SendIcon, TeachIcon, TrashIcon } from "../ui/Icons";
import { Burst, Sparkle, Twinkles } from "../ui/kawaii";
import Markdown from "../ui/Markdown";
import Diagram from "./Diagram";
import "./teach.css";

const LEVELS: { id: Level; label: string; hint: string }[] = [
  { id: "kid", label: "Simple", hint: "Explained like I'm 10" },
  { id: "beginner", label: "Beginner", hint: "New to the topic" },
  { id: "intermediate", label: "Deeper", hint: "I know the basics" },
];

const SUGGESTIONS = ["How does HTTPS work?", "What is a REST API?", "How does Git branching work?", "How do vaccines train the body?", "What happens when I type a URL?", "How does a neural network learn?"];

const LOADING_LINES = ["Finding the big picture…", "Thinking of a good analogy…", "Drawing the diagrams…", "Breaking it into small steps…", "Spotting common mix-ups…", "Writing a quick quiz…"];

type Phase = { kind: "home" } | { kind: "loading"; topic: string; level: Level } | { kind: "lesson"; lesson: Lesson };

export default function Teach({ mood }: { mood: Mood }) {
  const [phase, setPhase] = useState<Phase>({ kind: "home" });
  const [recent, setRecent] = useState<LessonInfo[]>([]);
  const [error, setError] = useState<string | null>(null);
  // Bumped when the user leaves a loading lesson, so a late result is dropped.
  const request = useRef(0);

  const refreshRecent = () => api.teachRecent().then(setRecent).catch(() => {});
  useEffect(() => {
    refreshRecent();
    // Dev preview: ?lesson=<id> opens a saved lesson straight away.
    const demo = import.meta.env.DEV && new URLSearchParams(location.search).get("lesson");
    if (demo) open(Number(demo));
  }, []);

  async function start(topic: string, level: Level) {
    const t = topic.trim();
    if (!t) return;
    const mine = ++request.current;
    setError(null);
    setPhase({ kind: "loading", topic: t, level });
    emit(UI_EVENTS.thinking);
    try {
      const lesson = await api.teachLesson(t, level);
      if (mine !== request.current) return;
      setPhase({ kind: "lesson", lesson });
      emit(UI_EVENTS.lessonReady);
      refreshRecent();
    } catch (e) {
      if (mine !== request.current) return;
      setError(String(e));
      setPhase({ kind: "home" });
      emit(UI_EVENTS.error);
    }
  }

  async function open(id: number) {
    try {
      setPhase({ kind: "lesson", lesson: await api.teachGet(id) });
    } catch (e) {
      setError(String(e));
    }
  }

  function home() {
    request.current++;
    setPhase({ kind: "home" });
  }

  return (
    <div className="teach">
      {phase.kind === "loading" ? (
        <Loading topic={phase.topic} mood={mood} onCancel={home} />
      ) : phase.kind === "lesson" ? (
        <LessonView
          key={phase.lesson.id}
          lesson={phase.lesson}
          onHome={home}
          onRelevel={(level) => start(phase.lesson.topic, level)}
          onLearn={(topic) => start(topic, phase.lesson.level)}
        />
      ) : (
        <Home
          recent={recent}
          error={error}
          onStart={start}
          onOpen={open}
          onDelete={async (id) => {
            await api.teachDelete(id);
            refreshRecent();
          }}
        />
      )}
    </div>
  );
}

function Home({
  recent,
  error,
  onStart,
  onOpen,
  onDelete,
}: {
  recent: LessonInfo[];
  error: string | null;
  onStart: (topic: string, level: Level) => void;
  onOpen: (id: number) => void;
  onDelete: (id: number) => void;
}) {
  const [topic, setTopic] = useState("");
  const [level, setLevel] = useState<Level>("beginner");

  return (
    <div className="teach-scroll">
      <div className="teach-home">
        <header className="teach-intro">
          <h2>
            What do you want to learn? <Sparkle size={14} tone="pink" className="kw-twinkle-inline" />
          </h2>
          <p>Name any topic. You'll get a short lesson with diagrams, one step at a time, and a quick quiz at the end.</p>
        </header>

        <form
          className="teach-ask"
          onSubmit={(e) => {
            e.preventDefault();
            onStart(topic, level);
          }}
        >
          <input autoFocus value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="e.g. How does DNS work?" aria-label="Topic" />
          <button className="send" type="submit" disabled={!topic.trim()} title="Start lesson" aria-label="Start lesson">
            <SendIcon size={17} />
          </button>
        </form>

        <div className="level-row">
          <div className="level-pick" role="radiogroup" aria-label="Depth">
            {LEVELS.map((l) => (
              <button key={l.id} type="button" role="radio" aria-checked={level === l.id} className={level === l.id ? "on" : ""} onClick={() => setLevel(l.id)}>
                {l.label}
              </button>
            ))}
          </div>
          <span className="level-hint">{LEVELS.find((l) => l.id === level)?.hint}</span>
        </div>

        {error && <div className="msg-error teach-error">{error}</div>}

        <section className="teach-section">
          <h3 className="teach-h">Suggestions</h3>
          <div className="teach-chips">
            {SUGGESTIONS.map((s) => (
              <button key={s} onClick={() => onStart(s, level)}>
                <span>{s}</span>
                <ArrowRightIcon size={15} />
              </button>
            ))}
          </div>
        </section>

        {recent.length > 0 && (
          <section className="teach-section">
            <h3 className="teach-h">Recent lessons</h3>
            <div className="lesson-list">
              {recent.map((r) => (
                <div key={r.id} className="lesson-item" role="button" tabIndex={0} onClick={() => onOpen(r.id)} onKeyDown={(e) => e.key === "Enter" && onOpen(r.id)}>
                  <span className="lesson-dot" aria-hidden>
                    <TeachIcon size={16} />
                  </span>
                  <span className="lesson-item-text">
                    <b>{r.title || r.topic}</b>
                    <span>
                      {LEVELS.find((l) => l.id === r.level)?.label ?? r.level} · {friendlyTime(r.created_at)}
                    </span>
                  </span>
                  <button
                    className="icon-btn"
                    title="Delete lesson"
                    aria-label="Delete lesson"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDelete(r.id);
                    }}
                  >
                    <TrashIcon size={15} />
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

function Loading({ topic, mood, onCancel }: { topic: string; mood: Mood; onCancel: () => void }) {
  const [line, setLine] = useState(0);
  const [progress, setProgress] = useState<number | null>(null);
  useEffect(() => {
    const t = setInterval(() => setLine((l) => (l + 1) % LOADING_LINES.length), 2600);
    // Cloud models stream, so there's a real progress figure; the local model doesn't.
    const un = listen<number>("teach://progress", (e) => setProgress(e.payload));
    return () => {
      clearInterval(t);
      un.then((f) => f());
    };
  }, []);
  return (
    <div className="teach-scroll">
      <div className="teach-loading">
        <div className="teach-loading-art">
          <Twinkles count={8} />
          <Character mood={mood === "idle" ? "thinking" : mood} size={80} />
        </div>
        <div className="teach-loading-topic">{topic}</div>
        <div className="teach-loading-line" key={line}>
          {LOADING_LINES[line]}
        </div>
        <div className={`teach-progress ${progress === null ? "indeterminate" : ""}`}>
          <span style={progress === null ? undefined : { width: `${Math.round(progress * 100)}%` }} />
        </div>
        <div className="skeleton-card" aria-hidden>
          <i style={{ width: "55%" }} />
          <i style={{ width: "92%" }} />
          <i style={{ width: "78%" }} />
          <div className="skeleton-diagram" />
        </div>
        <button className="btn ghost small" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}

type Page = { kind: "overview" } | { kind: "step"; index: number } | { kind: "recap" } | { kind: "quiz" };

function pageName(p: Page, lesson: Lesson) {
  if (p.kind === "overview") return "Overview";
  if (p.kind === "step") return lesson.steps[p.index].title;
  return p.kind === "recap" ? "Recap" : "Quiz";
}

/** Rough reading time: the text at ~200 words a minute, plus the quiz. */
function minutes(lesson: Lesson) {
  const text = [lesson.summary, lesson.analogy, ...lesson.steps.flatMap((s) => [s.explain, s.example, s.key_point])].join(" ");
  return Math.max(2, Math.round(text.split(/\s+/).length / 200 + lesson.quiz.length * 0.5));
}

function LessonView({
  lesson,
  onHome,
  onRelevel,
  onLearn,
}: {
  lesson: Lesson;
  onHome: () => void;
  onRelevel: (level: Level) => void;
  onLearn: (topic: string) => void;
}) {
  const pages: Page[] = [
    { kind: "overview" },
    ...lesson.steps.map((_, index) => ({ kind: "step" as const, index })),
    { kind: "recap" },
    ...(lesson.quiz.length ? [{ kind: "quiz" as const }] : []),
  ];
  // Dev preview: ?page=<n> opens the lesson at that page.
  const [at, setAt] = useState(() => (import.meta.env.DEV ? Math.min(pages.length - 1, Number(new URLSearchParams(location.search).get("page")) || 0) : 0));
  const [visited, setVisited] = useState(at);
  const [asking, setAsking] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const page = pages[at];
  const go = (i: number) => {
    const next = Math.max(0, Math.min(pages.length - 1, i));
    setAt(next);
    setVisited((v) => Math.max(v, next));
    scroller.current?.scrollTo({ top: 0 });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (asking || (e.target as HTMLElement).closest("input, textarea")) return;
      if (e.key === "ArrowRight") go(at + 1);
      if (e.key === "ArrowLeft") go(at - 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const level = LEVELS.find((l) => l.id === lesson.level);
  const simpler = lesson.level === "intermediate" ? "beginner" : "kid";
  const deeper = lesson.level === "kid" ? "beginner" : "intermediate";
  const last = at === pages.length - 1;

  return (
    <div className="lesson">
      <header className="lesson-top">
        <button className="icon-btn" onClick={onHome} title="All topics" aria-label="Back to all topics">
          <ArrowLeftIcon size={18} />
        </button>
        <div className="lesson-crumb">
          <b>{lesson.title || lesson.topic}</b>
          <span>
            {level?.label ?? lesson.level} · {lesson.steps.length} steps
          </span>
        </div>
        <button className="btn ghost small" onClick={() => setAsking(true)} title="Ask a question about this lesson">
          <ChatIcon size={15} />
          Ask
        </button>
      </header>

      <div className="lesson-main">
        <nav className="lesson-outline" aria-label="Lesson pages">
          <ol>
            {pages.map((p, i) => (
              <li key={i}>
                <button className={`${i === at ? "on" : ""} ${i < at || i <= visited ? "seen" : ""}`} onClick={() => go(i)} aria-current={i === at ? "step" : undefined}>
                  <span className="outline-num">{p.kind === "step" ? p.index + 1 : i < at ? <CheckIcon size={12} /> : "•"}</span>
                  <span className="outline-text">{pageName(p, lesson)}</span>
                </button>
              </li>
            ))}
          </ol>
        </nav>

        <div className="lesson-body" ref={scroller}>
          <article className="lesson-page" key={at}>
            {page.kind === "overview" && (
              <>
                <header className="lesson-hero">
                  <Twinkles count={5} />
                  <div className="hero-meta">
                    <span className="hero-chip">{level?.label ?? lesson.level}</span>
                    <span>
                      {lesson.steps.length} steps · ~{minutes(lesson)} min
                    </span>
                  </div>
                  <h2 className="lesson-title">{lesson.title || lesson.topic}</h2>
                  {lesson.hook && <p className="hero-hook">{lesson.hook}</p>}
                </header>
                <div className="big-idea">
                  <span className="big-idea-label">The big idea</span>
                  <p>{lesson.summary}</p>
                </div>
                <Diagram spec={lesson.overview} />
                {lesson.analogy && <Callout kind="analogy" icon={<BulbIcon size={16} />} title="Think of it like this" text={lesson.analogy} />}
                <h3 className="teach-h">In this lesson</h3>
                <ol className="step-map">
                  {lesson.steps.map((s, i) => (
                    <li key={i}>
                      <button onClick={() => go(i + 1)}>
                        <span className="step-num">{i + 1}</span>
                        <span className="step-map-text">
                          <b>{s.title}</b>
                          {s.key_point && <span>{s.key_point}</span>}
                        </span>
                        <ArrowRightIcon size={15} />
                      </button>
                    </li>
                  ))}
                </ol>
              </>
            )}

            {page.kind === "step" && <StepPage step={lesson.steps[page.index]} index={page.index} total={lesson.steps.length} />}

            {page.kind === "recap" && (
              <>
                <div className="lesson-kicker">Recap</div>
                <h2 className="lesson-title">What to remember</h2>
                <ul className="key-points">
                  {lesson.steps.map((s, i) => (
                    <li key={i}>
                      <span className="key-check">
                        <CheckIcon size={13} />
                      </span>
                      <span>
                        <b>{s.title}</b>
                        {s.key_point && <span>{s.key_point}</span>}
                      </span>
                    </li>
                  ))}
                </ul>
                {!!lesson.mixups?.length && (
                  <>
                    <h3 className="teach-h">Common mix-ups</h3>
                    <div className="mixups">
                      {lesson.mixups.map((x, i) => (
                        <div key={i} className="mixup">
                          <div className="myth">
                            <span className="mixup-mark">
                              <CloseIcon size={12} />
                            </span>
                            <span>{x.myth}</span>
                          </div>
                          <div className="truth">
                            <span className="mixup-mark">
                              <CheckIcon size={12} />
                            </span>
                            <span>{x.truth}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </>
                )}
                {lesson.terms.length > 0 && (
                  <>
                    <h3 className="teach-h">Key terms</h3>
                    <dl className="terms">
                      {lesson.terms.map((t) => (
                        <div key={t.term} className="term">
                          <dt>{t.term}</dt>
                          <dd>{t.meaning}</dd>
                        </div>
                      ))}
                    </dl>
                  </>
                )}
                <div className="relevel">
                  <span>Too hard, or too easy?</span>
                  <div>
                    {lesson.level !== "kid" && (
                      <button className="btn ghost small" onClick={() => onRelevel(simpler)}>
                        Explain simpler
                      </button>
                    )}
                    {lesson.level !== "intermediate" && (
                      <button className="btn ghost small" onClick={() => onRelevel(deeper)}>
                        Go deeper
                      </button>
                    )}
                  </div>
                </div>
                {!lesson.quiz.length && <NextTopics topics={lesson.next} onLearn={onLearn} />}
              </>
            )}

            {page.kind === "quiz" && (
              <>
                <Quiz quiz={lesson.quiz} onDone={onHome} />
                <NextTopics topics={lesson.next} onLearn={onLearn} />
              </>
            )}
          </article>
        </div>
      </div>

      <footer className="lesson-nav">
        <button className="btn ghost" disabled={at === 0} onClick={() => go(at - 1)} aria-label="Previous page">
          <ArrowLeftIcon size={15} />
          <span className="nav-label">Back</span>
        </button>
        <div className="page-track">
          <div className="page-segs">
            {pages.map((p, i) => (
              <button key={i} className={`seg-bar ${i === at ? "on" : ""} ${i < at ? "done" : ""}`} onClick={() => go(i)} aria-label={`Go to ${pageName(p, lesson)}`} title={pageName(p, lesson)} />
            ))}
          </div>
          <span className="page-count">
            {at + 1} of {pages.length}
          </span>
        </div>
        {last ? (
          <button className="btn primary" onClick={onHome}>
            Done
          </button>
        ) : (
          <button className="btn primary" onClick={() => go(at + 1)}>
            <span className="nav-label">{pages[at + 1].kind === "quiz" ? "Quiz" : "Next"}</span>
            <ArrowRightIcon size={15} />
          </button>
        )}
      </footer>

      {asking && <AskSheet lessonId={lesson.id} onClose={() => setAsking(false)} />}
    </div>
  );
}

function StepPage({ step, index, total }: { step: Lesson["steps"][number]; index: number; total: number }) {
  const compare = step.compare && step.compare.headers.length >= 2 && step.compare.rows.length ? step.compare : null;
  return (
    <>
      <header className="step-head">
        <span className="step-badge">{index + 1}</span>
        <div>
          <div className="lesson-kicker">
            Step {index + 1} of {total}
          </div>
          <h2 className="lesson-title">{step.title}</h2>
        </div>
      </header>
      <Markdown className="lesson-text" text={step.explain} />
      {step.diagram.nodes.length > 0 && <Diagram spec={step.diagram} />}
      {compare && <CompareTable compare={compare} />}
      <div className="callout-pair">
        {step.key_point && <Callout kind="remember" icon={<PinIcon size={16} />} title="Key takeaway" text={step.key_point} />}
        {step.example && <Callout kind="example" icon={<GlobeIcon size={16} />} title="Example" text={step.example} markdown />}
      </div>
    </>
  );
}

function CompareTable({ compare }: { compare: { headers: string[]; rows: string[][] } }) {
  return (
    <div className="compare">
      <table>
        <thead>
          <tr>
            {compare.headers.map((h, i) => (
              <th key={i}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {compare.rows.map((r, i) => (
            <tr key={i}>
              {compare.headers.map((_, j) => (
                <td key={j}>{r[j] ?? ""}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Follow-up topics, each a one-click new lesson. */
function NextTopics({ topics, onLearn }: { topics?: string[]; onLearn: (topic: string) => void }) {
  if (!topics?.length) return null;
  return (
    <section className="next-topics">
      <h3 className="teach-h">Keep learning</h3>
      <div className="teach-chips">
        {topics.map((t) => (
          <button key={t} onClick={() => onLearn(t)}>
            <span>{t}</span>
            <ArrowRightIcon size={15} />
          </button>
        ))}
      </div>
    </section>
  );
}

function Callout({ kind, icon, title, text, markdown }: { kind: string; icon: React.ReactNode; title: string; text: string; markdown?: boolean }) {
  return (
    <div className={`callout ${kind} ${text.includes("```") ? "wide" : ""}`}>
      <span className="callout-icon">{icon}</span>
      <div className="callout-body">
        <b>{title}</b>
        {markdown ? <Markdown className="callout-md" text={text} /> : <p>{text}</p>}
      </div>
    </div>
  );
}

function Quiz({ quiz, onDone }: { quiz: Lesson["quiz"]; onDone: () => void }) {
  const [picked, setPicked] = useState<(number | null)[]>(() => quiz.map(() => null));
  const answered = picked.filter((p) => p !== null).length;
  const score = picked.filter((p, i) => p === quiz[i].answer).length;
  const finished = answered === quiz.length;

  function pick(q: number, option: number) {
    if (picked[q] !== null) return;
    setPicked((p) => p.map((v, i) => (i === q ? option : v)));
    emit(UI_EVENTS.quiz, option === quiz[q].answer);
  }

  return (
    <>
      <div className="lesson-kicker">Check yourself</div>
      <h2 className="lesson-title">Quick quiz</h2>
      {quiz.map((q, qi) => {
        const chosen = picked[qi];
        return (
          <div key={qi} className="quiz-q">
            <div className="quiz-question">
              <span className="quiz-n">{qi + 1}.</span>
              <span>{q.question}</span>
            </div>
            <div className="quiz-options">
              {q.options.map((o, oi) => {
                const state = chosen === null ? "" : oi === q.answer ? "right" : oi === chosen ? "wrong" : "dim";
                return (
                  <button key={oi} className={`quiz-option ${state}`} disabled={chosen !== null} onClick={() => pick(qi, oi)}>
                    <span className="quiz-letter">
                      {state === "right" ? <CheckIcon size={13} /> : state === "wrong" ? <CloseIcon size={13} /> : String.fromCharCode(65 + oi)}
                      {state === "right" && chosen === oi && <Burst count={9} spread={30} />}
                    </span>
                    <span>{o}</span>
                  </button>
                );
              })}
            </div>
            {chosen !== null && (
              <div className={`quiz-why ${chosen === q.answer ? "right" : "wrong"}`}>
                <b>{chosen === q.answer ? "Correct. " : "Not quite. "}</b>
                {q.why}
              </div>
            )}
          </div>
        );
      })}
      {finished && (
        <div className={`quiz-score ${score === quiz.length ? "perfect" : ""}`}>
          {score === quiz.length && <Twinkles count={8} />}
          <div className="quiz-score-buddy">
            <Character mood={score === quiz.length ? "proud" : score >= quiz.length / 2 ? "happy" : "caring"} size={56} face still />
            {score === quiz.length && <Burst count={14} spread={60} big />}
          </div>
          <div className="quiz-score-num">
            {score}/{quiz.length}
          </div>
          <div className="quiz-score-text">
            <b>{score === quiz.length ? "Perfect, you've got it." : score >= quiz.length / 2 ? "Nice work, nearly there." : "Worth another look at the steps."}</b>
            <div className="quiz-score-actions">
              <button className="btn ghost small" onClick={() => setPicked(quiz.map(() => null))}>
                Try again
              </button>
              <button className="btn primary small" onClick={onDone}>
                New topic
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function AskSheet({ lessonId, onClose }: { lessonId: number; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [answers, setAnswers] = useState<LessonAnswer[]>([]);
  const [error, setError] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    end.current?.scrollIntoView({ behavior: "smooth" });
  }, [answers, busy]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  async function ask() {
    const question = q.trim();
    if (!question || busy) return;
    setBusy(true);
    setError(null);
    emit(UI_EVENTS.thinking);
    try {
      const a = await api.teachAsk(lessonId, question);
      setAnswers((all) => [...all, a]);
      setQ("");
      emit(UI_EVENTS.lessonReady);
    } catch (e) {
      setError(String(e));
      emit(UI_EVENTS.error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="ask-sheet-backdrop" onClick={onClose}>
      <aside className="ask-sheet" onClick={(e) => e.stopPropagation()} aria-label="Ask about this lesson">
        <div className="ask-sheet-head">
          <b>Ask about this lesson</b>
          <button className="icon-btn" onClick={onClose} title="Close" aria-label="Close">
            <CloseIcon size={16} />
          </button>
        </div>
        <div className="ask-sheet-body">
          {answers.length === 0 && !busy && <p className="ask-empty">Anything unclear? Ask a question and get an answer with a diagram.</p>}
          {answers.map((a, i) => (
            <div key={i} className="ask-answer">
              <div className="ask-q">{a.question}</div>
              <Markdown text={a.answer} />
              <Diagram spec={a.diagram} />
            </div>
          ))}
          {busy && (
            <div className="dots ask-busy">
              <i />
              <i />
              <i />
            </div>
          )}
          {error && <div className="msg-error">{error}</div>}
          <div ref={end} />
        </div>
        <form
          className="teach-ask"
          onSubmit={(e) => {
            e.preventDefault();
            ask();
          }}
        >
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Why does…? What if…?" aria-label="Your question" />
          <button className="send" type="submit" disabled={!q.trim() || busy} title="Ask" aria-label="Ask">
            <SendIcon size={17} />
          </button>
        </form>
      </aside>
    </div>
  );
}
