import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { api, friendlyTime, parseTs, Task } from "./api";
import { startFocus } from "./panel/focus";
import Character from "./companion/Character";
import { BellIcon, ClockIcon, PlayIcon, TrashIcon } from "./ui/Icons";
import { Twinkles, useBurst } from "./ui/kawaii";
import { FANTA } from "./ui/fanta";

export default function Tasks({ onCount }: { onCount: (n: number) => void }) {
  const [emptyLine] = useState(() => FANTA.emptyTasks());
  const [tasks, setTasks] = useState<Task[]>([]);
  const [draft, setDraft] = useState("");
  const [showDone, setShowDone] = useState(false);

  useEffect(() => {
    const refresh = () =>
      api.listTasks(true).then((t) => {
        setTasks(t);
        onCount(t.filter((x) => !x.done).length);
      });
    refresh();
    const un = listen("tasks://changed", refresh);
    return () => {
      un.then((f) => f());
    };
  }, [onCount]);

  const open = tasks.filter((t) => !t.done);
  const done = tasks.filter((t) => t.done);

  async function add() {
    const title = draft.trim();
    if (!title) return;
    setDraft("");
    await api.addTask(title);
  }

  return (
    <section className="tasks">
      <form
        className="task-add"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Add a task and press Enter" />
      </form>

      {open.length === 0 && (
        <div className="empty">
          <div className="empty-art">
            <Twinkles count={6} />
            <Character mood="proud" size={84} />
          </div>
          <br />
          <b className="empty-title">{emptyLine}</b>
          {FANTA.emptyTasksHint}
        </div>
      )}
      <ul>
        {open.map((t) => (
          <TaskRow key={t.id} task={t} />
        ))}
      </ul>

      {done.length > 0 && (
        <>
          <button className="link" onClick={() => setShowDone(!showDone)}>
            {showDone ? "Hide" : "Show"} done ({done.length})
          </button>
          {showDone && (
            <ul className="done">
              {done.map((t) => (
                <TaskRow key={t.id} task={t} />
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

function TaskRow({ task: t }: { task: Task }) {
  const overdue = !t.done && t.due_at && parseTs(t.due_at).getTime() < Date.now();
  const [bursts, fire] = useBurst({ count: 8, spread: 24 });
  return (
    <li className="task">
      <span className="task-check">
        <input
          type="checkbox"
          checked={t.done}
          aria-label={t.done ? "Mark as not done" : "Mark as done"}
          onChange={(e) => {
            if (e.target.checked) fire();
            api.setTaskDone(t.id, e.target.checked);
          }}
        />
        {bursts}
      </span>
      <div className="task-body">
        <span className="task-title">{t.title}</span>
        <span className="chips">
          {t.due_at && (
            <span className={`chip ${overdue ? "overdue" : ""}`}>
              <ClockIcon size={12} /> Due {friendlyTime(t.due_at)}
            </span>
          )}
          {t.remind_at && (
            <span className="chip">
              <BellIcon size={12} /> {friendlyTime(t.remind_at)}
            </span>
          )}
        </span>
      </div>
      {!t.done && (
        <button className="icon" title="Focus on this" aria-label="Focus on this" onClick={() => startFocus(undefined, t.id)}>
          <PlayIcon size={13} />
        </button>
      )}
      <button className="icon" title="Delete" aria-label="Delete" onClick={() => api.deleteTask(t.id)}>
        <TrashIcon size={14} />
      </button>
    </li>
  );
}
