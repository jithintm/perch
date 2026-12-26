import { useState } from "react";
import { Menu } from "./Menu";
import { Invite } from "./Invite";
import { openLink } from "./Body";
import type { Mail } from "./mail";
import { expand, SHOW_AS, type Meeting } from "./repeat";

export type { Meeting };
export interface Owner { edit: (e: Meeting, series?: boolean) => void; drop: (e: Meeting, series?: boolean) => void }
const HOUR = 3_600_000;
const TEAMS = "https://teams.microsoft.com/l/meetup-join/sample";

/** Sample meetings plus every invite in the mail that has not been declined. Not every meeting has a call link. */
export function events(mails: Mail[], now = Date.now(), own: Meeting[] = []): Meeting[] {
  const day = new Date(now).setHours(0, 0, 0, 0);
  const made = ([
    ["Retro", -1, 16, 1, "Teams", true, "Mei Tanaka"], ["Hiring sync", -2, 11, 0.5, "Room 2.01", false, "Ravi Krishnan"], ["Roadmap review", -3, 14, 1.5, "Teams", true, "Priya Nair"], ["Roadmap follow-up", -3, 14.5, 0.5, "Teams", true, "Priya Nair"], ["On-call handover", -4, 10, 0.5, "Teams", true, "Noah Williams"],
    ["Stand-up", 0, 9.5, 0.25, "Teams", true, "Arjun Menon"], ["Lunch with Sofia", 0, 13, 1, "Cafeteria", false, "Sofia Rossi"], ["Focus time", 0, 15, 2, "", false, "You"],
    ["1:1 with Priya", 1, 10, 0.5, "Teams", true, "Priya Nair"], ["Sprint planning", 2, 11, 1, "Room 4.12", true, "Lukas Becker"], ["Incident review", 3, 12, 0.5, "Teams", true, "Noah Williams"],
    ["Design sync", 4, 13, 0.5, "Room 2.01", false, "Elena Petrova"], ["Demo", 5, 14, 1, "Teams", true, "Ana Souza"],
  ] as const).map(([title, offset, hour, long, where, call, organizer], i): Meeting => ({
    id: `s${i}`, title, start: day + offset * 24 * HOUR + hour * HOUR, end: day + offset * 24 * HOUR + (hour + long) * HOUR,
    where, join: call ? TEAMS : undefined, organizer, attendees: organizer === "You" ? [] : [organizer, "You", "Daniel Okafor"],
  }));
  const invited = mails.filter((m) => m.invite && m.invite.answer !== "declined" && !["junk", "deleted"].includes(m.folder)).map((m) => ({ ...m.invite!, id: `m${m.id}`, title: m.subject, mail: m.id }));
  // Series are written out for a year back and two ahead.
  return [...made, ...invited, ...expand(own, day - 366 * 24 * HOUR, day + 732 * 24 * HOUR)].sort((a, b) => a.start - b.start);
}
// One formatter for the app: making one for every row is what makes long lists slow.
const clock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
export const time = (at: number) => clock.format(at);

export function Details(props: { event: Meeting; open: (mail: number) => void; owner: Owner }) {
  const [full, setFull] = useState(false);
  return (
    <>
      <Facts {...props} />
      <button className="chip expand-event" onClick={() => setFull(true)}>View invite</button>
      {full && <Invite event={props.event} close={() => setFull(false)} edit={props.event.mine ? () => { setFull(false); props.owner.edit(props.event); } : undefined} />}
    </>
  );
}

function Facts({ event, open, owner }: { event: Meeting; open: (mail: number) => void; owner: Owner }) {
  return (
    <div className="details">
      <p>{new Date(event.start).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}, {time(event.start)} – {time(event.end)}</p>
      {event.where && <p>{event.where}</p>}
      {event.mine && <p>{SHOW_AS.find(([k]) => k === (event.showAs ?? "busy"))![1]}{event.private && " · Private"}{event.recurrence && " · Repeats"}{event.category && ` · ${event.category}`}</p>}
      {!!event.optional?.length && <p>Optional: {event.optional.join(", ")}</p>}
      {event.organizer && <p>Organised by {event.organizer}</p>}
      {!!event.attendees?.length && <p>Invited: {event.attendees.join(", ")}</p>}
      {event.notes && <p className="notes">{event.notes}</p>}
      <div className="actions">
        {event.end < Date.now() ? <small>Ended</small> : event.join ? <button className="chip primary" onClick={() => openLink(event.join!)}>Join meeting</button> : <small>{event.online ? "Teams link is added once connected" : "No meeting link"}</small>}
        {event.mail !== undefined && <button className="chip" onClick={() => open(event.mail!)}>Open invite</button>}
        {event.mine && (event.seriesId && event.recurrence ? <>
          <button className="chip" onClick={() => owner.edit(event)}>Edit this one</button><button className="chip" onClick={() => owner.edit(event, true)}>Edit series</button>
          <button className="chip" onClick={() => owner.drop(event)}>Delete this one</button><button className="chip" onClick={() => owner.drop(event, true)}>Delete series</button>
        </> : <><button className="chip" onClick={() => owner.edit(event)}>Edit</button><button className="chip" onClick={() => owner.drop(event)}>Delete</button></>)}
      </div>
    </div>
  );
}

/** What can be done with an event from where it sits: hand `ask` to onContextMenu and draw `menu`. */
export function useEventMenu(owner: Owner) {
  const [at, setAt] = useState<{ event: Meeting; x: number; y: number } | null>(null);
  const [shown, setShown] = useState<Meeting | null>(null);
  const ask = (event: Meeting) => (e: React.MouseEvent) => { e.preventDefault(); e.stopPropagation(); setAt({ event, x: e.clientX, y: e.clientY }); };
  const event = at?.event;
  const menu = (
    <>
      {at && event && <Menu x={at.x} y={at.y} close={() => setAt(null)} items={[
        { label: "View invite", run: () => setShown(event) },
        ...(event.join ? [{ label: "Join meeting", run: () => openLink(event.join!) }] : []),
        ...(event.mine ? [{ label: "Edit", line: true, run: () => owner.edit(event) }, { label: "Delete", danger: true, run: () => owner.drop(event) }] : []),
      ]} />}
      {shown && <Invite event={shown} close={() => setShown(null)} edit={shown.mine ? () => { setShown(null); owner.edit(shown); } : undefined} />}
    </>
  );
  return { ask, menu };
}

/** A meeting that opens in place. */
export function EventRow({ event, expanded, toggle, open, owner }: { event: Meeting; expanded: boolean; toggle: () => void; open: (mail: number) => void; owner: Owner }) {
  const { ask, menu } = useEventMenu(owner);
  return (
    <div className={event.end < Date.now() ? "event past" : "event"} onContextMenu={ask(event)}>
      {menu}
      <button aria-expanded={expanded} onClick={toggle}>
        <time>{event.isAllDay ? "All day" : <>{time(event.start)}<br />{time(event.end)}</>}</time>
        <span><b>{event.title}</b><br />{event.where || "No location"}{event.answer && ` · ${event.answer}`}</span>
      </button>
      {!expanded && event.join && event.end > Date.now() && <button className="chip primary" onClick={() => openLink(event.join!)}>Join</button>}
      {expanded && <Details event={event} open={open} owner={owner} />}
    </div>
  );
}
