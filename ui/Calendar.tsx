import { ArrowLeft01Icon, ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useRef, useState } from "react";
import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import { Menu } from "./Menu";
import { Details, EventRow, time, useEventMenu, type Meeting, type Owner } from "./Events";
import type { CalendarSettings } from "./settings";

const HOUR = 3_600_000, TALL = 48;
type View = "day" | "work" | "week" | "month" | "agenda";
export const startOfDay = (at: number) => new Date(at).setHours(0, 0, 0, 0);
const addDays = (at: number, n: number) => { const d = new Date(at); d.setDate(d.getDate() + n); return d.getTime(); };
const addMonths = (at: number, n: number) => { const d = new Date(at); d.setDate(1); d.setMonth(d.getMonth() + n); return d.getTime(); };
/** Whether a meeting touches that day, and whether it belongs in the strip above the hours. */
const on = (e: Meeting, day: number) => e.start < addDays(day, 1) && e.end > day;
const long = (e: Meeting) => !!e.isAllDay || startOfDay(e.start) !== startOfDay(e.end - 1);

/** Meetings that overlap share the width between them; one that stands alone takes all of it. */
export function columns(list: Meeting[]) {
  const placed: { e: Meeting; col: number; count: number }[] = [];
  let ends: number[] = [], start = 0, until = 0;
  const close = () => { for (let i = start; i < placed.length; i++) placed[i].count = ends.length; start = placed.length; ends = []; };
  for (const e of [...list].sort((a, b) => a.start - b.start || b.end - a.end)) {
    if (e.start >= until) close();
    let col = ends.findIndex((end) => end <= e.start);
    if (col < 0) col = ends.length;
    ends[col] = e.end;
    until = Math.max(until, e.end);
    placed.push({ e, col, count: 1 });
  }
  close();
  return placed;
}

const HUES = ["sky", "violet", "teal", "amber", "green", "rose"];
/** A colour of its own for a category, or else for whoever set the meeting up. */
export const hue = (e: Meeting) => `var(--tone-${e.category ? { Blue: "sky", Green: "green", Orange: "amber", Purple: "violet", Red: "rose", Yellow: "amber" }[e.category] : HUES[[...(e.organizer ?? e.title)].reduce((n, c) => n + c.charCodeAt(0), 0) % HUES.length]})`;
const tint = (e: Meeting) => ({ "--c": hue(e) }) as React.CSSProperties;

/** The small month beside the calendar. */
export function MiniMonth({ day, pick, weekStart, list }: { day: number; pick: (day: number) => void; weekStart: number; list: Meeting[] }) {
  const [month, setMonth] = useState(day);
  useEffect(() => setMonth(day), [day]);
  const first = new Date(month).setDate(1), start = addDays(startOfDay(first), -((new Date(first).getDay() - weekStart + 7) % 7));
  const cells = Array.from({ length: 42 }, (_, i) => addDays(start, i));
  const today = startOfDay(Date.now());
  return (
    <div className="mini-month">
      <header><b>{new Date(month).toLocaleDateString(undefined, { month: "long", year: "numeric" })}</b>
        <button className="icon" aria-label="Previous month" onClick={() => setMonth(addMonths(month, -1))}>‹</button><button className="icon" aria-label="Next month" onClick={() => setMonth(addMonths(month, 1))}>›</button></header>
      {cells.slice(0, 7).map((d) => <span key={d}>{new Date(d).toLocaleDateString(undefined, { weekday: "narrow" })}</span>)}
      {cells.map((d) => <button key={d} className={`${d === today ? "today" : ""} ${d === day ? "picked" : ""} ${new Date(d).getMonth() === new Date(month).getMonth() ? "" : "other"} ${list.some((e) => on(e, d)) ? "busy" : ""}`} onClick={() => pick(d)}>{new Date(d).getDate()}</button>)}
    </div>
  );
}

export function Calendar({ list, open, owner, create, set, day, setDay, add }: { list: Meeting[]; open: (mail: number) => void; owner: Owner; create: (start: number, end: number) => void; set: CalendarSettings; day: number; setDay: (day: number) => void; add: () => void }) {
  const [view, setView] = useState<View>("work");
  const [picked, setPicked] = useState<string | null>(null);
  // The card opens beside what was pressed.
  const [spot, setSpot] = useState({ left: 0, top: 0 });
  const { ask, menu } = useEventMenu(owner);
  const [empty, setEmpty] = useState<{ x: number; y: number; start: number } | null>(null);
  const newHere = (start: number) => (e: React.MouseEvent) => { e.preventDefault(); setEmpty({ x: e.clientX, y: e.clientY, start }); };
  const grid = useRef<HTMLDivElement>(null);
  useEffect(() => { if (grid.current) grid.current.scrollTop = set.dayStart * TALL; }, [view, set.dayStart]);
  // A press on empty time, dragged down or not, asks for a new event there. Half hour steps.
  const [drag, setDrag] = useState<{ day: number; a: number; b: number } | null>(null);
  const slotAt = (e: React.PointerEvent) => Math.max(0, Math.min(47, Math.floor((e.clientY - e.currentTarget.getBoundingClientRect().top) / (TALL / 2))));
  const range = drag && { from: Math.min(drag.a, drag.b), to: Math.max(drag.a, drag.b) + 1 };
  const finish = () => {
    if (!drag || !range) return;
    setDrag(null);
    const stamp = (slot: number) => new Date(drag.day).setHours(0, slot * 30, 0, 0);
    create(stamp(range.from), stamp(range.to));
  };

  const back = (from: number) => addDays(from, -((new Date(from).getDay() - set.weekStart + 7) % 7));
  const first = back(day);
  const week = Array.from({ length: 7 }, (_, i) => addDays(first, i));
  const days = view === "day" ? [day] : view === "work" ? week.filter((d) => set.workDays.includes(new Date(d).getDay())) : week;
  const month = new Date(day).getMonth();
  const cells = Array.from({ length: 42 }, (_, i) => addDays(back(new Date(day).setDate(1)), i));
  const move = (n: number) => setDay(view === "month" ? addMonths(day, n) : addDays(day, n * (view === "day" ? 1 : 7)));
  const event = list.find((e) => e.id === picked);
  const now = Date.now();
  const pick = (id: string, from?: React.MouseEvent) => {
    if (from) { const r = from.currentTarget.getBoundingClientRect(); setSpot({ left: r.right + 330 < innerWidth ? r.right + 8 : Math.max(8, r.left - 328), top: Math.max(8, Math.min(r.top, innerHeight - 340)) }); }
    setPicked(picked === id ? null : id);
  };

  return (
    <div className="calendar">
      <div className="bar">
        <button className="chip" onClick={() => setDay(startOfDay(Date.now()))}>Today</button>
        <button className="icon" aria-label="Earlier" onClick={() => move(-1)}><HugeiconsIcon icon={ArrowLeft01Icon} size={16} /></button>
        <button className="icon" aria-label="Later" onClick={() => move(1)}><HugeiconsIcon icon={ArrowRight01Icon} size={16} /></button>
        <h2>{new Date(view === "month" || view === "agenda" ? day : (days[0] ?? day)).toLocaleDateString(undefined, { month: "long", year: "numeric" })}</h2>
        <span className="grow" />
        <button className="chip primary" onClick={add}>+ New event</button>
        <SegmentedControl label="Calendar view" value={view} onValueChange={(v) => setView(v as View)} options={[{ value: "day", label: "Day" }, { value: "work", label: "Work week" }, { value: "week", label: "Week" }, { value: "month", label: "Month" }, { value: "agenda", label: "Agenda" }]} />
      </div>
      {view === "agenda" ? (
        <div className="agenda">
          {list.filter((e) => e.end >= day && e.start < addDays(day, 60)).map((e, i, all) => (
            <div key={e.id}>
              {(i === 0 || startOfDay(all[i - 1].start) !== startOfDay(e.start)) && <h3>{new Date(e.start).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}</h3>}
              <EventRow event={e} expanded={picked === e.id} toggle={() => pick(e.id)} open={open} owner={owner} />
            </div>
          ))}
        </div>
      ) : view === "month" ? (
        <div className="month">
          {cells.slice(0, 7).map((d) => <span key={d} className="month-head">{new Date(d).toLocaleDateString(undefined, { weekday: "short" })}</span>)}
          {cells.map((d) => {
            const here = list.filter((e) => on(e, d));
            return (
              <div key={d} className={`cell${new Date(d).getMonth() === month ? "" : " other"}${d === startOfDay(now) ? " today" : ""}`}
                onContextMenu={newHere(new Date(d).setHours(set.dayStart + 1))}
                onClick={(e) => { if (e.target === e.currentTarget) create(new Date(d).setHours(set.dayStart + 1), new Date(d).setHours(set.dayStart + 1, 30)); }}>
                <button className="date" title="Open day" onClick={() => { setDay(d); setView("day"); }}>{new Date(d).getDate()}</button>
                {here.slice(0, 3).map((e) => <button key={e.id} style={tint(e)} className={`mini ${e.showAs ?? ""}`} aria-pressed={picked === e.id} onContextMenu={ask(e)} onClick={(x) => pick(e.id, x)}>{!long(e) && <time>{time(e.start)}</time>} {e.title}</button>)}
                {here.length > 3 && <button className="rest" onClick={() => { setDay(d); setView("day"); }}>{here.length - 3} more</button>}
              </div>
            );
          })}
        </div>
      ) : (
        <>
          <div className="days">{days.map((d) => <span key={d} className={d === startOfDay(now) ? "today" : ""}>{new Date(d).toLocaleDateString(undefined, { weekday: "short" })} <b>{new Date(d).getDate()}</b></span>)}</div>
          {days.some((d) => list.some((e) => long(e) && on(e, d))) && (
            <div className="days all-day">{days.map((d) => <span key={d}>{list.filter((e) => long(e) && on(e, d)).map((e) => <button key={e.id} style={tint(e)} className={`mini ${e.showAs ?? ""}`} aria-pressed={picked === e.id} onContextMenu={ask(e)} onClick={(x) => pick(e.id, x)}>{e.title}</button>)}</span>)}</div>
          )}
          <div className="grid" ref={grid}>
            <div className="hours">{Array.from({ length: 24 }, (_, h) => <span key={h} style={{ height: TALL }}>{h ? time(new Date().setHours(h, 0, 0, 0)) : ""}</span>)}</div>
            {days.map((d) => {
              const placed = columns(list.filter((e) => !long(e) && startOfDay(e.start) === d));
              return (
                <div key={d} className="day" style={{ height: 24 * TALL, backgroundSize: `100% ${TALL}px` }}
                  onPointerDown={(e) => { if (e.button || e.target !== e.currentTarget) return; e.currentTarget.setPointerCapture(e.pointerId); const s = slotAt(e); setPicked(null); setDrag({ day: d, a: s, b: s }); }}
                  onPointerMove={(e) => { if (drag?.day === d) setDrag({ ...drag, b: slotAt(e) }); }}
                  onPointerUp={finish} onPointerCancel={() => setDrag(null)}
                  onContextMenu={(e) => { const y = e.clientY - e.currentTarget.getBoundingClientRect().top; newHere(new Date(d).setHours(0, Math.floor(y / (TALL / 2)) * 30, 0, 0))(e); }}>
                  {drag?.day === d && range && <i className="ghost" style={{ top: (range.from * TALL) / 2, height: ((range.to - range.from) * TALL) / 2 }} />}
                  {placed.map(({ e, col, count }) => (
                    <button key={e.id} className={`slot ${e.showAs ?? ""}`} aria-pressed={picked === e.id} onContextMenu={ask(e)} onClick={(x) => pick(e.id, x)}
                      style={{ ...tint(e), top: ((e.start - d) / HOUR) * TALL, height: Math.max(20, ((e.end - e.start) / HOUR) * TALL - 2), left: `${(col / count) * 100}%`, width: `calc(${100 / count}% - 3px)` }}>
                      <b>{e.title}</b>{e.end - e.start >= 45 * 60_000 && <small>{time(e.start)} – {time(e.end)}</small>}
                    </button>
                  ))}
                  {d === startOfDay(now) && <i className="now" style={{ top: ((now - d) / HOUR) * TALL }} />}
                </div>
              );
            })}
          </div>
        </>
      )}
      {event && view !== "agenda" && (
        <aside className="popped" style={spot}>
          <header><b>{event.title}</b><button className="icon" aria-label="Close" onClick={() => setPicked(null)}>×</button></header>
          <Details event={event} open={open} owner={owner} />
        </aside>
      )}
      {menu}
      {empty && <Menu x={empty.x} y={empty.y} close={() => setEmpty(null)} items={[{ label: "New event here", run: () => create(empty.start, empty.start + 30 * 60_000) }]} />}
    </div>
  );
}
