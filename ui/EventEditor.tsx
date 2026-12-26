import { confirm } from "./confirm";
import { DateField, Select, TimeField } from "./controls";
import { LIVE, meetingLink } from "./account";
import { useEffect, useRef, useState } from "react";
import { split } from "./draft";
import { time } from "./Events";
import { PeopleList, type Person } from "./people";
import { clash, dayKey, REMINDERS, SHOW_AS, type Meeting, type Repeat, type ShowAs } from "./repeat";
import { external } from "./safe";

export interface EventDraft {
  id: string; replaces?: string; seriesId?: string; title: string; date: string; endDate: string; from: string; to: string; isAllDay: boolean;
  guests: string; optional: string; where: string; online: boolean; notes: string; showAs: ShowAs; reminder: number;
  every: "" | Repeat["every"]; interval: number; until: string; skip?: string[];
  responseRequested: boolean; allowForwarding: boolean; hideAttendees: boolean; category: string; private: boolean;
}
export const CATEGORIES = ["Blue", "Green", "Orange", "Purple", "Red", "Yellow"];

const HALF = 1_800_000;
const two = (n: number) => String(n).padStart(2, "0");
const clockOf = (at: number) => { const d = new Date(at); return `${two(d.getHours())}:${two(d.getMinutes())}`; };
const at = (date: string, clock: string) => new Date(`${date}T${clock}`).getTime();
const nextDay = (date: string) => new Date(at(date, "00:00")).setDate(new Date(at(date, "00:00")).getDate() + 1);

/** A new event. Without a time it starts at the next half hour. */
export function newEvent(start?: number, end?: number, fill: Partial<EventDraft> = {}, reminder = 15, minutes = 30): EventDraft {
  const from = start ?? Math.ceil(Date.now() / HALF) * HALF, to = end ?? from + minutes * 60_000;
  return {
    id: `e${Date.now()}`, title: "", date: dayKey(from), endDate: dayKey(to), from: clockOf(from), to: clockOf(to), isAllDay: false,
    guests: "", optional: "", where: "", online: false, notes: "", showAs: "busy", reminder, every: "", interval: 1, until: "",
    responseRequested: true, allowForwarding: true, hideAttendees: false, category: "", private: false, ...fill,
  };
}
/** Editing one date of a series makes an event of its own; `series` edits them all. */
export function editEvent(e: Meeting, own: Meeting[], series = false): EventDraft {
  const master = e.seriesId ? own.find((x) => x.id === e.seriesId) : undefined;
  const one = !!master?.recurrence && !series && e.id.includes("@");
  const s = series && master ? master : e;
  return newEvent(s.start, s.end, {
    id: one ? `e${Date.now()}` : s.id, replaces: one ? e.id : undefined, seriesId: one ? master!.id : s.recurrence ? undefined : s.seriesId,
    // An all-day event ends at the midnight after its last day.
    endDate: dayKey(s.isAllDay ? s.end - 1 : s.end), title: s.title, isAllDay: !!s.isAllDay, guests: (s.attendees ?? []).join(", "), optional: (s.optional ?? []).join(", "),
    where: s.where, online: !!s.online, notes: s.notes ?? "", showAs: s.showAs ?? "busy", reminder: s.reminder ?? -1,
    every: one ? "" : (s.recurrence?.every ?? ""), interval: s.recurrence?.interval ?? 1, until: s.recurrence?.until ?? "", skip: one ? undefined : s.skip,
    responseRequested: s.responseRequested ?? true, allowForwarding: s.allowForwarding ?? true, hideAttendees: !!s.hideAttendees, category: s.category ?? "", private: !!s.private,
  });
}
export function toMeeting(d: EventDraft): Meeting {
  return {
    id: d.id, title: d.title.trim() || "(no title)", start: at(d.date, d.isAllDay ? "00:00" : d.from), end: d.isAllDay ? nextDay(d.endDate) : at(d.endDate, d.to),
    where: d.where.trim() || (d.online && !LIVE ? "Teams" : ""), organizer: "You", attendees: split(d.guests), optional: split(d.optional), notes: d.notes.trim() || undefined,
    online: d.online, mine: true, showAs: d.showAs, reminder: d.reminder, isAllDay: d.isAllDay, seriesId: d.seriesId, skip: d.skip,
    recurrence: d.every ? { every: d.every, interval: Math.max(1, d.interval), until: d.until || undefined } : undefined,
    responseRequested: d.responseRequested, allowForwarding: d.allowForwarding, hideAttendees: d.hideAttendees, category: d.category || undefined, private: d.private,
  };
}

/** The link is the place when there is none, and otherwise the first line of the description. */
export function withLink(d: EventDraft, was: string, link: string): Meeting {
  const without = (text: string) => (was && link !== was ? text.split(was).join("").trim() : text);
  const clean = { ...d, where: without(d.where), notes: without(d.notes) };
  const made = toMeeting(clean);
  if (!link || `${clean.where} ${clean.notes}`.includes(link)) return made;
  return clean.where.trim() ? { ...made, notes: [link, made.notes].filter(Boolean).join("\n\n") } : { ...made, where: link };
}

/** Moving the start takes the end with it, so the event keeps its length. */
export function moveStart(d: EventDraft, date: string, from: string): Partial<EventDraft> {
  const was = at(d.date, d.from), now = at(date, from), end = at(d.endDate, d.to);
  if (Number.isNaN(was) || Number.isNaN(now) || Number.isNaN(end) || end <= was) return { date, from, endDate: d.endDate < date ? date : d.endDate };
  if (d.isAllDay) return { date, from, endDate: dayKey(at(date, "00:00") + (at(d.endDate, "00:00") - at(d.date, "00:00"))) };
  return { date, from, endDate: dayKey(now + end - was), to: clockOf(now + end - was) };
}

export function EventEditor({ start, existing, agenda, people, save, close }: {
  start: EventDraft; existing: boolean; agenda: Meeting[]; people: Person[]; save: (m: Meeting, replaces?: string) => void; close: () => void;
}) {
  const [d, setD] = useState(start);
  const [optional, setOptional] = useState(!!start.optional);
  const put = (patch: Partial<EventDraft>) => setD({ ...d, ...patch });
  const title = useRef<HTMLInputElement>(null);
  useEffect(() => title.current?.focus(), []);

  const first = useRef(meetingLink(`${start.where} ${start.notes}`) ?? "").current;
  const [link, setLink] = useState(first);
  const event = LIVE && !d.online ? withLink(d, first, link.trim()) : toMeeting(d);
  // Outlook does not take Teams off a meeting that has it, and keeps its link in the description.
  const hadTeams = LIVE && existing && start.online;
  const complete = !Number.isNaN(event.start) && !Number.isNaN(event.end);
  const guests = [...split(d.guests), ...split(d.optional)];
  const bad = guests.filter((g) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(g));
  const outside = guests.filter((g) => !bad.includes(g) && external(g));
  const busy = complete && d.showAs !== "free" ? clash(agenda, event, d.replaces ?? d.id) : undefined;
  const missing = !d.title.trim() ? "Add a title to save." : !complete ? "Pick a date and time." : event.end <= event.start ? "It has to end after it starts." : bad.length ? `Not an address: ${bad.join(", ")}` : "";
  const trySave = () => { if (!missing) save(event, d.replaces); };
  // Work typed here is only thrown away on a second ask.
  const leave = () => {
    if (d === start && link === first) return close();
    void confirm({ title: "Discard changes?", body: "What you changed in this event is not saved.", action: "Discard", final: true }).then((yes) => { if (yes) close(); });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); leave(); }
      if (e.metaKey && e.key === "Enter") { e.preventDefault(); trySave(); }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  });
  const tick = (key: "responseRequested" | "allowForwarding" | "hideAttendees" | "private", label: string) =>
    <label className="tick"><input type="checkbox" checked={d[key]} onChange={(e) => put({ [key]: e.target.checked })} /> {label}</label>;

  const seriesOn = (on: boolean) => put({ every: on ? d.every || "weekly" : "" });

  return (
    <div className="cover" data-tauri-drag-region>
      <form className="event-page" role="dialog" aria-label={existing ? "Edit event" : "New event"} onSubmit={(e) => { e.preventDefault(); trySave(); }}>
        <header data-tauri-drag-region><h2>{existing ? "Edit event" : "New event"}{d.replaces && " (this date only)"}</h2><span className="grow" data-tauri-drag-region /><button type="button" className="icon" aria-label="Close" onClick={leave}>×</button></header>
        <div className="ribbon">
          <button type="submit" className="chip primary" disabled={!!missing}>Save  ⌘↵</button>
          {/* Repeating events are not sent to Outlook yet. */}
          {!d.replaces && !LIVE && <span className="seg"><button type="button" aria-pressed={!d.every} onClick={() => seriesOn(false)}>Event</button><button type="button" aria-pressed={!!d.every} onClick={() => seriesOn(true)}>Series</button></span>}
          <label>Show as<Select value={d.showAs} onChange={(e) => put({ showAs: e.target.value as ShowAs })}>{SHOW_AS.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</Select></label>
          <label>Reminder<Select value={d.reminder} onChange={(e) => put({ reminder: Number(e.target.value) })}>{REMINDERS.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</Select></label>
          <label>Category<Select value={d.category} onChange={(e) => put({ category: e.target.value })}><option value="">None</option>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</Select></label>
          {tick("private", "Private")}
          <details className="drop"><summary>Response options</summary><div>{tick("responseRequested", "Request responses")}{!LIVE && <>{tick("allowForwarding", "Allow forwarding")}{tick("hideAttendees", "Hide guest list")}</>}</div></details>
          <span className="grow" />
          <button type="button" className="chip" onClick={leave}>Cancel</button>
        </div>
        <div className="event-cols">
          <div className="event-main">
            <section className="card">
              <PeopleList id="guests" people={people} />
              <input ref={title} className="big" placeholder="Add title" aria-label="Title" value={d.title} onChange={(e) => put({ title: e.target.value })} />
              <div className="line">
                <input type="email" multiple list="guests" placeholder="Invite required attendees" aria-label="Guests" value={d.guests} onChange={(e) => put({ guests: e.target.value })} />
                {!optional && <button type="button" className="chip" onClick={() => setOptional(true)}>+ Optional</button>}
              </div>
              {optional && <input type="email" multiple list="guests" placeholder="Invite optional attendees" aria-label="Optional guests" value={d.optional} onChange={(e) => put({ optional: e.target.value })} />}
              <div className="line">
                <span className="pair">
                <DateField label="Date" value={d.date} onChange={(v) => put(moveStart(d, v, d.from))} />
                {!d.isAllDay && <TimeField label="Starts" value={d.from} onChange={(v) => put(moveStart(d, d.date, v))} />}
                </span>
                <span className="pair">
                <span>to</span>
                <DateField label="End date" value={d.endDate} min={d.date} onChange={(v) => put({ endDate: v })} />
                {!d.isAllDay && <TimeField label="Ends" value={d.to} onChange={(v) => put({ to: v })} />}
                </span>
                <label className="tick"><input type="checkbox" checked={d.isAllDay} onChange={(e) => put({ isAllDay: e.target.checked, showAs: e.target.checked ? "free" : "busy" })} /> All day</label>
              </div>
              {d.every && !d.replaces && <div className="line">
                <label className="field">Repeats<Select value={d.every} onChange={(e) => put({ every: e.target.value as EventDraft["every"] })}><option value="daily">Daily</option><option value="weekdays">Every weekday</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option><option value="yearly">Yearly</option></Select></label>
                <label className="field">Every<input type="number" min={1} max={99} value={d.interval} disabled={d.every === "weekdays"} onChange={(e) => put({ interval: Number(e.target.value) })} /></label>
                <label className="field">Until<DateField label="No end" value={d.until} min={d.date} onChange={(v) => put({ until: v })} /></label>
              </div>}
              <input placeholder="Add a place" aria-label="Place" value={d.where} onChange={(e) => put({ where: e.target.value })} />
              {LIVE && <label className="tick"><input type="checkbox" checked={d.online} disabled={hadTeams} onChange={(e) => put({ online: e.target.checked })} /> Teams meeting {d.online && !hadTeams && <small>Outlook adds the link when you save.</small>}</label>}
              {LIVE && !d.online && <input type="url" placeholder="Meeting link: paste from Teams, Meet or Zoom" aria-label="Meeting link" value={link} onChange={(e) => setLink(e.target.value)} />}
              {!LIVE && <label className="tick"><input type="checkbox" checked={d.online} onChange={(e) => put({ online: e.target.checked })} /> Teams meeting {d.online && <small>The link is added once Outlook is connected.</small>}</label>}
            </section>
            <section className="card notes">{hadTeams && <p className="hint hint-quiet">This holds the Teams join details, so it can only be changed in Outlook.</p>}<textarea readOnly={hadTeams} placeholder="Add a description" aria-label="Notes" value={d.notes} onChange={(e) => put({ notes: e.target.value })} /></section>
            <p className={missing || outside.length || busy ? "hint" : "hint hint-quiet"}>
              {missing || [outside.length ? `Outside the company: ${outside.join(", ")}.` : "", busy ? `Clashes with ${busy.title}, ${time(busy.start)} – ${time(busy.end)}.` : ""].filter(Boolean).join(" ") || (guests.length ? (LIVE ? `Outlook emails ${guests.length === 1 ? "the guest" : `the ${guests.length} guests`} when you save.` : "Saved on this Mac. Invites are not sent until Outlook is connected.") : "")}
            </p>
          </div>
          <DayPreview date={d.date} agenda={agenda} event={complete ? event : undefined} self={d.replaces ?? d.id}
            move={(date) => put(moveStart(d, date, d.from))}
            pick={(start) => { const length = complete && event.end > event.start && !d.isAllDay ? event.end - event.start : 1_800_000; put({ date: dayKey(start), from: clockOf(start), endDate: dayKey(start + length), to: clockOf(start + length), isAllDay: false }); }} />
        </div>
      </form>
    </div>
  );
}

const TALL = 48;
/** The chosen day beside the form: what is already there, and where this would land. A click moves it. */
function DayPreview({ date, agenda, event, self, move, pick }: { date: string; agenda: Meeting[]; event?: Meeting; self: string; move: (date: string) => void; pick: (start: number) => void }) {
  const day = at(date, "00:00"), end = day + 86_400_000;
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (box.current && event) box.current.scrollTop = Math.max(0, ((event.start - day) / 3_600_000 - 2) * TALL); }, [date]);
  if (Number.isNaN(day)) return <aside className="preview-day" />;
  const step = (by: number) => move(dayKey(new Date(day).setDate(new Date(day).getDate() + by)));
  const place = (e: Meeting) => ({ top: ((Math.max(e.start, day) - day) / 3_600_000) * TALL, height: Math.max(20, ((Math.min(e.end, end) - Math.max(e.start, day)) / 3_600_000) * TALL - 2) });
  const there = agenda.filter((e) => e.start < end && e.end > day && !e.isAllDay && e.id !== self);
  return (
    <aside className="preview-day" aria-label="The day">
      <header><button type="button" className="icon" aria-label="Previous day" onClick={() => step(-1)}>‹</button><button type="button" className="icon" aria-label="Next day" onClick={() => step(1)}>›</button><b>{new Date(day).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}</b></header>
      <div className="preview-scroll" ref={box}>
        <div className="preview-grid" style={{ height: 24 * TALL, backgroundSize: `100% ${TALL}px` }} onClick={(e) => { const y = e.clientY - e.currentTarget.getBoundingClientRect().top; pick(new Date(day).setHours(0, Math.floor(y / (TALL / 2)) * 30, 0, 0)); }}>
          {Array.from({ length: 24 }, (_, h) => <span key={h} style={{ top: h * TALL }}>{new Date(new Date(day).setHours(h)).toLocaleTimeString(undefined, { hour: "numeric" })}</span>)}
          {there.map((e) => <div key={e.id} className="busy-block" style={place(e)}>{e.title}</div>)}
          {event && !event.isAllDay && event.end > event.start && <div className="this-block" style={place(event)}>{event.title}</div>}
        </div>
      </div>
    </aside>
  );
}
