import { useState } from "react";
import { EventRow, type Meeting, type Owner } from "./Events";
import type { Mail } from "./mail";

export interface Task { id: number; text: string; done: boolean }

/** The strip on the right: what is on today, and what still needs doing. */
export function MyDay({ list, flagged, tasks, setTasks, openMail, unflag, close, owner, create }: {
  list: Meeting[]; flagged: Mail[]; tasks: Task[]; setTasks: (t: Task[]) => void; openMail: (id: number) => void; unflag: (m: Mail) => void; close: () => void; owner: Owner; create: () => void;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const today = new Date().toDateString();
  const meetings = list.filter((e) => new Date(e.start).toDateString() === today);
  return (
    <aside className="myday" aria-label="My Day">
      <header><b>My Day</b><small>{new Date().toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "short" })}</small><button className="icon" aria-label="Close My Day" onClick={close}>×</button></header>
      <div className="myday-scroll">
        <button className="new-event" onClick={create}>+ New event</button>
        {meetings.map((e) => <EventRow key={e.id} event={e} expanded={picked === e.id} toggle={() => setPicked(picked === e.id ? null : e.id)} open={openMail} owner={owner} />)}
        {!meetings.length && <p className="hint-quiet">Nothing on the calendar today.</p>}
        <h3>To do</h3>
        <input className="add" placeholder="Add a task" aria-label="Add a task" onKeyDown={(e) => {
          const text = e.currentTarget.value.trim();
          if (e.key === "Enter" && text) { setTasks([...tasks, { id: Date.now(), text, done: false }]); e.currentTarget.value = ""; }
        }} />
        {tasks.map((t) => (
          <label key={t.id} className={t.done ? "task done" : "task"}>
            <input type="checkbox" checked={t.done} onChange={() => setTasks(tasks.map((x) => (x.id === t.id ? { ...x, done: !x.done } : x)))} />
            <span>{t.text}</span>
            <button aria-label={`Remove ${t.text}`} onClick={() => setTasks(tasks.filter((x) => x.id !== t.id))}>×</button>
          </label>
        ))}
        {flagged.length > 0 && <h3>Flagged mail</h3>}
        {flagged.map((m) => (
          <div key={m.id} className="task">
            <input type="checkbox" aria-label={`Done: ${m.subject}`} checked={false} onChange={() => unflag(m)} />
            <button className="link" onClick={() => openMail(m.id)}>{m.subject}<small>{m.from}</small></button>
          </div>
        ))}
      </div>
    </aside>
  );
}
