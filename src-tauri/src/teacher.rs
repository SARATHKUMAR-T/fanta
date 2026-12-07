//! Teacher mode: turns a topic into a short visual lesson - a big-picture
//! diagram, an analogy, a few steps (each with its own diagram), key terms and a
//! quiz. The model describes diagrams as nodes and edges rather than writing
//! diagram code, so a small local model can't produce one that fails to render.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};

use crate::llm::Message;
use crate::{brain, db, AppState};

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct Node {
    pub id: String,
    pub label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct Edge {
    pub from: String,
    pub to: String,
    pub label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct Diagram {
    /// "flow" (a process), "sequence" (who talks to whom, in order),
    /// "tree" (parts of a whole), or "cycle" (a loop that repeats).
    pub kind: String,
    pub nodes: Vec<Node>,
    pub edges: Vec<Edge>,
}

/// A small table setting things side by side (row vs column storage, HTTP vs HTTPS...).
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct Compare {
    pub headers: Vec<String>,
    pub rows: Vec<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct Step {
    pub title: String,
    pub explain: String,
    pub example: String,
    pub key_point: String,
    /// Empty (no nodes) when a picture wouldn't add anything.
    pub diagram: Diagram,
    /// Empty when there's nothing to compare.
    pub compare: Compare,
}

/// Something people often get wrong, and what's actually true.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct Mixup {
    pub myth: String,
    pub truth: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct Term {
    pub term: String,
    pub meaning: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct Question {
    pub question: String,
    pub options: Vec<String>,
    pub answer: usize,
    pub why: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct Lesson {
    pub id: i64,
    pub topic: String,
    pub level: String,
    pub title: String,
    pub summary: String,
    /// Why it's worth knowing, in a sentence.
    pub hook: String,
    pub analogy: String,
    pub overview: Diagram,
    pub steps: Vec<Step>,
    pub terms: Vec<Term>,
    pub mixups: Vec<Mixup>,
    pub quiz: Vec<Question>,
    /// Topics to learn next.
    pub next: Vec<String>,
}

/// An answer to a follow-up question about a lesson.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct Answer {
    pub question: String,
    pub answer: String,
    pub diagram: Diagram,
}

#[derive(Debug, Clone, Serialize)]
pub struct LessonInfo {
    pub id: i64,
    pub topic: String,
    pub title: String,
    pub level: String,
    pub created_at: String,
}

pub const LEVELS: [&str; 3] = ["kid", "beginner", "intermediate"];

fn level_guide(level: &str) -> &'static str {
    match level {
        "kid" => "Explain it to a curious 10-year-old: everyday words only, short sentences, playful analogies, \
                  no jargon at all. 3 steps.",
        "intermediate" => "The learner knows the basics: use the real terms (bold them once), explain how it works \
                           underneath and why it's designed that way, name trade-offs, and include real commands, code or \
                           numbers where the topic has them. 4-5 steps.",
        _ => "The learner is new to this: plain words, define each term the first time (in bold), one idea per step, \
              concrete examples. 3-4 steps.",
    }
}

const TEACHER_PROMPT: &str = r#"You are an excellent, visual teacher. Your lessons make an idea click: they start from why it
matters, build one idea per step in a sensible order, and use concrete examples rather than vague descriptions.

Writing:
- title: a clear title for the topic. hook: one sentence on why this is worth knowing (a real situation).
- summary: the whole idea in 1-2 plain sentences.
- analogy: one vivid everyday analogy that maps onto how it really works (say what maps to what).
- Each step: a short title (no numbering), and explain in 3-5 sentences of Markdown. Bold the key term the first
  time it appears. Say HOW and WHY, not just WHAT. For programming topics put real code in a ```lang block.
- example: one specific real-world example with names, numbers or code - never generic.
- key_point: the one thing to remember from the step, under 14 words.
- compare: when the step contrasts things (before/after, A vs B, options), a small table: 2-4 headers and 2-5
  rows of short cells. Otherwise give empty headers and rows.
- terms: 3-6 key words with plain one-line meanings.
- mixups: 2-3 common misconceptions: myth (what people wrongly think) and truth (what's actually so).
- quiz: 3-4 multiple-choice questions with 3-4 plausible options; answer is the 0-based index of the right one;
  why explains it in one sentence. Ask about understanding and applying ideas, not wording.
- next: 2-3 short follow-up topics to learn after this one.

Diagrams (nodes and edges) must teach something the text alone doesn't:
- kind "flow": a process; edges in order. "sequence": parties exchanging messages over time - nodes are the
  parties, each edge is one message, in order, at least 2 messages. "tree": a whole and its parts (edges go
  parent -> child, one root). "cycle": a loop that repeats (the last edge returns to the first node).
- 3-7 nodes. Ids are short (a, b, c). Node labels are concrete things or states, 1-5 words.
- Edge labels say what actually happens or passes along that arrow, 1-4 words: "sends public key",
  "hashes password", "returns 200 OK". Never filler like "next", "then", "leads to", "apply", "becomes".
  In a tree, leave edge labels empty unless they add meaning.
- No "Start" or "End" nodes. Don't just restate the step's sentences as boxes.
- The overview shows the whole topic at a glance; each step's diagram zooms into that step and differs from it.
- If a step is better without a picture, give it an empty diagram (no nodes, no edges)."#;

fn diagram_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "kind": { "type": "string", "enum": ["flow", "sequence", "tree", "cycle"] },
            "nodes": { "type": "array", "items": {
                "type": "object",
                "properties": { "id": { "type": "string" }, "label": { "type": "string" } },
                "required": ["id", "label"]
            }},
            "edges": { "type": "array", "items": {
                "type": "object",
                "properties": { "from": { "type": "string" }, "to": { "type": "string" }, "label": { "type": "string" } },
                "required": ["from", "to", "label"]
            }}
        },
        "required": ["kind", "nodes", "edges"]
    })
}

fn lesson_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "title": { "type": "string" },
            "hook": { "type": "string" },
            "summary": { "type": "string" },
            "analogy": { "type": "string" },
            "overview": diagram_schema(),
            "steps": { "type": "array", "items": {
                "type": "object",
                "properties": {
                    "title": { "type": "string" },
                    "explain": { "type": "string" },
                    "example": { "type": "string" },
                    "key_point": { "type": "string" },
                    "diagram": diagram_schema(),
                    "compare": {
                        "type": "object",
                        "properties": {
                            "headers": { "type": "array", "items": { "type": "string" } },
                            "rows": { "type": "array", "items": { "type": "array", "items": { "type": "string" } } }
                        },
                        "required": ["headers", "rows"]
                    }
                },
                "required": ["title", "explain", "example", "key_point", "diagram"]
            }},
            "terms": { "type": "array", "items": {
                "type": "object",
                "properties": { "term": { "type": "string" }, "meaning": { "type": "string" } },
                "required": ["term", "meaning"]
            }},
            "quiz": { "type": "array", "items": {
                "type": "object",
                "properties": {
                    "question": { "type": "string" },
                    "options": { "type": "array", "items": { "type": "string" } },
                    "answer": { "type": "integer" },
                    "why": { "type": "string" }
                },
                "required": ["question", "options", "answer", "why"]
            }},
            "mixups": { "type": "array", "items": {
                "type": "object",
                "properties": { "myth": { "type": "string" }, "truth": { "type": "string" } },
                "required": ["myth", "truth"]
            }},
            "next": { "type": "array", "items": { "type": "string" } }
        },
        "required": ["title", "hook", "summary", "analogy", "overview", "steps", "terms", "mixups", "quiz", "next"]
    })
}

fn answer_schema() -> Value {
    json!({
        "type": "object",
        "properties": { "answer": { "type": "string" }, "diagram": diagram_schema() },
        "required": ["answer", "diagram"]
    })
}

/// The JSON object in a reply that may wrap it in prose or a ```json fence.
fn extract_json(text: &str) -> anyhow::Result<Value> {
    let start = text.find('{').ok_or_else(|| anyhow::anyhow!("the model didn't return a lesson"))?;
    let end = text.rfind('}').ok_or_else(|| anyhow::anyhow!("the model's lesson was cut off"))?;
    Ok(serde_json::from_str(&text[start..=end])?)
}

/// Asks the user's chosen model for JSON matching `schema`. The local model is
/// constrained to the schema; cloud models are told it and their reply parsed.
async fn ask_json(app: &AppHandle, system: &str, user: &str, schema: &Value) -> anyhow::Result<Value> {
    let state = app.state::<AppState>();
    if !brain::is_cloud(app) {
        let messages = [Message::new("system", system), Message::new("user", user)];
        return state.ollama.complete_json(&state.persona.model, &messages, schema).await;
    }
    let system = format!("{system}\n\nReply with only a JSON object matching this JSON schema, no prose:\n{schema}");
    let messages = [Message::new("system", system), Message::new("user", user)];
    let mut chars = 0usize;
    let reply = brain::chat(app, &messages, &[], |t| {
        chars += t.len();
        // Roughly how far along it is, for the progress bar (a lesson is ~9k characters).
        let _ = app.emit("teach://progress", (chars as f64 / 9000.0).min(0.95));
    })
    .await?;
    extract_json(&reply.content)
}

/// Fixes what models commonly get wrong, so the UI can trust the shape.
fn tidy(lesson: &mut Lesson) {
    lesson.steps.retain(|s| !s.title.trim().is_empty() || !s.explain.trim().is_empty());
    tidy_diagram(&mut lesson.overview);
    for s in &mut lesson.steps {
        s.title = strip_numbering(&s.title);
        tidy_diagram(&mut s.diagram);
        // A diagram that's only too small to say anything, or a copy of the overview, is noise.
        if !useful(&s.diagram) || same_diagram(&s.diagram, &lesson.overview) {
            s.diagram = Diagram::default();
        }
        tidy_compare(&mut s.compare);
    }
    if !useful(&lesson.overview) {
        lesson.overview = Diagram::default();
    }
    lesson.terms.retain(|t| !t.term.trim().is_empty());
    lesson.mixups.retain(|m| !m.myth.trim().is_empty() && !m.truth.trim().is_empty());
    lesson.next.retain(|t| !t.trim().is_empty());
    lesson.next.truncate(3);
    lesson.quiz.retain(|q| q.options.len() >= 2 && q.answer < q.options.len() && !q.question.trim().is_empty());
}

/// "1. Hello", "Step 2: Hello" -> "Hello": the lesson numbers its steps itself.
fn strip_numbering(title: &str) -> String {
    let t = title.trim();
    let stepped = t.to_lowercase().starts_with("step ");
    let t = if stepped { &t[5..] } else { t };
    let rest = t.trim_start_matches(|c: char| c.is_ascii_digit());
    // Digits then a separator ("1." "2)" "3:"), or after "Step", digits then a space.
    let sep = rest.starts_with(['.', ')', ':', '-', '–']) || (stepped && rest.starts_with(' '));
    if rest.len() < t.len() && sep {
        let rest = rest.trim_start_matches(['.', ')', ':', '-', '–']).trim_start();
        if !rest.is_empty() {
            return rest.to_string();
        }
    }
    title.trim().to_string()
}

/// Big enough to show something: two parties trading at least two messages, or three or more boxes.
fn useful(d: &Diagram) -> bool {
    if d.kind == "sequence" {
        d.nodes.len() >= 2 && d.edges.len() >= 2
    } else {
        d.nodes.len() >= 3
    }
}

fn same_diagram(a: &Diagram, b: &Diagram) -> bool {
    let labels = |d: &Diagram| {
        let mut v: Vec<String> = d.nodes.iter().map(|n| n.label.trim().to_lowercase()).collect();
        v.sort();
        v
    };
    !a.nodes.is_empty() && labels(a) == labels(b)
}

fn tidy_compare(c: &mut Compare) {
    c.headers.retain(|h| !h.trim().is_empty());
    let n = c.headers.len();
    c.rows.retain(|r| r.iter().any(|cell| !cell.trim().is_empty()));
    for r in &mut c.rows {
        r.resize(n, String::new());
    }
    if n < 2 || c.rows.is_empty() {
        *c = Compare::default();
    }
}

/// Edge labels that say nothing about what happens.
const FILLER: &[&str] = &[
    "next", "then", "leads to", "goes to", "to", "and", "apply", "becomes", "step", "flow", "->", "→", "continue",
    "proceed",
];

fn tidy_diagram(d: &mut Diagram) {
    if !["flow", "sequence", "tree", "cycle"].contains(&d.kind.as_str()) {
        d.kind = "flow".into();
    }
    d.nodes.retain(|n| !n.id.trim().is_empty());
    let mut seen = std::collections::HashSet::new();
    d.nodes.retain(|n| seen.insert(n.id.clone()));
    for n in &mut d.nodes {
        if n.label.trim().is_empty() {
            n.label = n.id.clone();
        }
    }
    // An edge to a node the model forgot to list: add it, labelled with its id.
    for e in d.edges.clone() {
        for id in [&e.from, &e.to] {
            if !id.trim().is_empty() && !d.nodes.iter().any(|n| &n.id == id) {
                d.nodes.push(Node { id: id.clone(), label: id.clone() });
            }
        }
    }
    d.edges.retain(|e| !e.from.trim().is_empty() && !e.to.trim().is_empty());
    for e in &mut d.edges {
        if FILLER.contains(&e.label.trim().to_lowercase().as_str()) {
            e.label.clear();
        }
    }
    // A tree whose every edge says the same thing ("contains") reads better without them.
    if d.kind == "tree" && d.edges.len() > 1 {
        let first = d.edges[0].label.trim().to_lowercase();
        if d.edges.iter().all(|e| e.label.trim().to_lowercase() == first) {
            d.edges.iter_mut().for_each(|e| e.label.clear());
        }
    }
}

pub async fn lesson(app: &AppHandle, topic: &str, level: &str) -> anyhow::Result<Lesson> {
    let topic = topic.trim();
    if topic.is_empty() {
        anyhow::bail!("tell me what you'd like to learn");
    }
    let level = if LEVELS.contains(&level) { level } else { "beginner" };
    let system = format!("{TEACHER_PROMPT}\n\nLevel: {}", level_guide(level));
    let value = ask_json(app, &system, &format!("Teach me: {topic}"), &lesson_schema()).await?;
    let mut lesson: Lesson = serde_json::from_value(value)?;
    tidy(&mut lesson);
    if lesson.steps.is_empty() {
        anyhow::bail!("the model's lesson had no steps - try again, or phrase the topic differently");
    }
    lesson.topic = topic.to_string();
    lesson.level = level.to_string();
    let state = app.state::<AppState>();
    lesson.id =
        db::insert_lesson(&state.db.lock().unwrap(), topic, &lesson.title, level, &serde_json::to_string(&lesson)?)?;
    Ok(lesson)
}

/// Answers a follow-up question in the context of a lesson, with a diagram.
pub async fn ask(app: &AppHandle, lesson_id: i64, question: &str) -> anyhow::Result<Answer> {
    let question = question.trim();
    if question.is_empty() {
        anyhow::bail!("ask me something about the lesson");
    }
    let lesson = get(app, lesson_id)?;
    let outline = lesson
        .steps
        .iter()
        .enumerate()
        .map(|(i, s)| format!("{}. {}: {}", i + 1, s.title, s.explain))
        .collect::<Vec<_>>()
        .join("\n");
    let system = format!(
        "{TEACHER_PROMPT}\n\nLevel: {}\n\nYou already taught this lesson:\n{}\n{}\n{outline}\n\n\
         Now answer the learner's follow-up in 2-4 short sentences, building on the lesson, \
         and draw one diagram that makes the answer clear.",
        level_guide(&lesson.level),
        lesson.title,
        lesson.summary
    );
    let value = ask_json(app, &system, question, &answer_schema()).await?;
    let mut answer: Answer = serde_json::from_value(value)?;
    tidy_diagram(&mut answer.diagram);
    answer.question = question.to_string();
    Ok(answer)
}

pub fn get(app: &AppHandle, id: i64) -> anyhow::Result<Lesson> {
    let json = db::get_lesson(&app.state::<AppState>().db.lock().unwrap(), id)?
        .ok_or_else(|| anyhow::anyhow!("that lesson is gone"))?;
    let mut lesson: Lesson = serde_json::from_str(&json)?;
    lesson.id = id;
    Ok(lesson)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_json_in_prose() {
        let v = extract_json("Sure! ```json\n{\"title\": \"DNS\"}\n```").unwrap();
        assert_eq!(v["title"], "DNS");
        assert!(extract_json("no lesson here").is_err());
    }

    #[test]
    fn tidies_diagrams() {
        let mut d = Diagram {
            kind: "mindmap".into(),
            nodes: vec![
                Node { id: "a".into(), label: "Browser".into() },
                Node { id: "a".into(), label: "dup".into() },
                Node { id: "b".into(), label: "".into() },
            ],
            edges: vec![
                Edge { from: "a".into(), to: "b".into(), label: "asks".into() },
                Edge { from: "b".into(), to: "c".into(), label: "".into() },
                Edge { from: "".into(), to: "a".into(), label: "".into() },
            ],
        };
        tidy_diagram(&mut d);
        assert_eq!(d.kind, "flow");
        let labels: Vec<_> = d.nodes.iter().map(|n| n.label.as_str()).collect();
        assert_eq!(labels, ["Browser", "b", "c"]);
        assert_eq!(d.edges.len(), 2);
    }

    #[test]
    fn strips_step_numbers() {
        assert_eq!(strip_numbering("1. ClientHello: the first hello"), "ClientHello: the first hello");
        assert_eq!(strip_numbering("Step 2: Verify"), "Verify");
        assert_eq!(strip_numbering("3D printing basics"), "3D printing basics");
        assert_eq!(strip_numbering("42"), "42");
    }

    #[test]
    fn drops_filler_and_useless_diagrams() {
        let mut l = Lesson {
            overview: Diagram {
                kind: "tree".into(),
                nodes: vec![
                    Node { id: "a".into(), label: "A".into() },
                    Node { id: "b".into(), label: "B".into() },
                    Node { id: "c".into(), label: "C".into() },
                ],
                edges: vec![
                    Edge { from: "a".into(), to: "b".into(), label: "contains".into() },
                    Edge { from: "a".into(), to: "c".into(), label: "Contains".into() },
                ],
            },
            steps: vec![
                Step {
                    title: "Seq".into(),
                    diagram: Diagram {
                        kind: "sequence".into(),
                        nodes: vec![
                            Node { id: "x".into(), label: "X".into() },
                            Node { id: "y".into(), label: "Y".into() },
                        ],
                        edges: vec![Edge { from: "x".into(), to: "y".into(), label: "hi".into() }],
                    },
                    compare: Compare { headers: vec!["A".into(), "B".into()], rows: vec![vec!["1".into()]] },
                    ..Default::default()
                },
                Step {
                    title: "Flow".into(),
                    diagram: Diagram {
                        kind: "flow".into(),
                        nodes: vec![
                            Node { id: "x".into(), label: "X".into() },
                            Node { id: "y".into(), label: "Y".into() },
                            Node { id: "z".into(), label: "Z".into() },
                        ],
                        edges: vec![Edge { from: "x".into(), to: "y".into(), label: "Then".into() }],
                    },
                    ..Default::default()
                },
            ],
            ..Default::default()
        };
        tidy(&mut l);
        assert!(l.overview.edges.iter().all(|e| e.label.is_empty()));
        assert!(l.steps[0].diagram.nodes.is_empty(), "one message isn't a sequence");
        assert_eq!(l.steps[0].compare.rows[0], ["1", ""]);
        assert_eq!(l.steps[1].diagram.edges[0].label, "");
    }

    #[test]
    fn drops_two_box_flows() {
        let mut d = Diagram {
            kind: "flow".into(),
            nodes: vec![Node { id: "a".into(), label: "CSV".into() }, Node { id: "b".into(), label: "Parquet".into() }],
            edges: vec![Edge { from: "a".into(), to: "b".into(), label: "converts".into() }],
        };
        tidy_diagram(&mut d);
        assert!(!useful(&d));
    }

    #[test]
    fn drops_broken_quiz_questions() {
        let mut l = Lesson {
            steps: vec![Step { title: "One".into(), ..Default::default() }],
            quiz: vec![
                Question {
                    question: "Ok?".into(),
                    options: vec!["a".into(), "b".into()],
                    answer: 1,
                    why: String::new(),
                },
                Question {
                    question: "Bad index".into(),
                    options: vec!["a".into(), "b".into()],
                    answer: 2,
                    why: String::new(),
                },
                Question { question: "One option".into(), options: vec!["a".into()], answer: 0, why: String::new() },
            ],
            ..Default::default()
        };
        tidy(&mut l);
        assert_eq!(l.quiz.len(), 1);
    }
}
