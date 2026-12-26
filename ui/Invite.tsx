import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { invitation, LIVE, meetingOf, respond, type Invitation, type Response } from "./account";
import { Body, openLink } from "./Body";
import type { Mail } from "./mail";
import type { Meeting } from "./repeat";

const SAID: Record<string, string> = { Accepted: "Accepted", Declined: "Declined", TentativelyAccepted: "Maybe", Organizer: "Organiser" };
const stamp = (at: number) => new Date(at).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** The invitation as it was sent: who was asked, what each answered, and what it says. */
export function Invite({ event, close, edit }: { event: Meeting; close: () => void; edit?: () => void }) {
  const [full, setFull] = useState<Invitation | null>(null);
  const [problem, setProblem] = useState("");
  const [answer, setAnswer] = useState<Response | null>(null);
  useEffect(() => {
    let live = true;
    if (LIVE) void invitation(event.id).then((got) => live && setFull(got), () => live && setProblem("Could not fetch the invitation."));
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopImmediatePropagation(); close(); } };
    addEventListener("keydown", onKey, true);
    return () => { live = false; removeEventListener("keydown", onKey, true); };
  }, [event.id]);
  const guests = full?.guests ?? [...(event.attendees ?? []).map((a) => ({ address: a, optional: false, said: "" })), ...(event.optional ?? []).map((a) => ({ address: a, optional: true, said: "" }))];
  const send = (how: Response) => { setProblem(""); void respond(event.id, how).then(() => setAnswer(how), () => setProblem("Outlook did not accept that answer.")); };
  return createPortal(
    <div className="cover" data-tauri-drag-region>
      <div className="event-read" role="dialog" aria-label={event.title}>
        <header data-tauri-drag-region><h2>{event.title}</h2><span className="grow" data-tauri-drag-region />
          {edit && <button className="chip" onClick={edit}>Edit</button>}<button className="icon" aria-label="Close" onClick={close}>×</button></header>
        <section className="card details">
          <p>{stamp(event.start)} – {stamp(event.end)}</p>
          {event.where && <p>{event.where}</p>}
          <p>Organised by {event.organizer ?? "someone else"}</p>
          {event.join && <p><button className="chip primary" onClick={() => openLink(event.join!)}>Join meeting</button></p>}
          {LIVE && !event.mine && <p className="answers">{(["accept", "tentativelyaccept", "decline"] as const).map((how) => <button key={how} className="chip" aria-pressed={answer === how} onClick={() => send(how)}>{{ accept: "Accept", tentativelyaccept: "Maybe", decline: "Decline" }[how]}</button>)} <small>{answer ? "Sent to the organiser." : "Your answer is mailed to the organiser."}</small></p>}
        </section>
        {guests.length > 0 && <section className="card">
          <h3>Invited</h3>
          {guests.map((g) => <p key={g.address} className="guest"><span>{g.address}{g.optional && <small> optional</small>}</span><small>{SAID[g.said] ?? "No answer yet"}</small></p>)}
        </section>}
        <section className="card">
          {problem && <p className="hint">{problem}</p>}
          {full ? (full.html || full.text ? <Body mail={{ folder: "inbox" } as Mail} content={{ id: 0, html: full.html, text: full.text }} trusted={false} /> : <p className="hint-quiet">No message with this invitation.</p>)
            : LIVE && !problem ? <p className="hint-quiet">Fetching…</p> : <p>{event.notes}</p>}
        </section>
      </div>
    </div>, document.body);
}

/** A meeting request, answered where it is read. */
export function InviteCard({ eventId }: { eventId: string }) {
  const [found, setFound] = useState<{ meeting: Meeting; said: string } | null>(null);
  const [state, setState] = useState("");
  useEffect(() => {
    let live = true;
    void meetingOf(eventId).then((got) => live && setFound(got), () => live && setState("This meeting is no longer in your calendar."));
    return () => { live = false; };
  }, [eventId]);
  if (!found) return state ? <p className="hint-quiet">{state}</p> : null;
  const { meeting: event, said } = found;
  const send = (how: Response) => { setState("Sending…"); void respond(event.id, how).then(() => { setState("Sent to the organiser."); setFound({ meeting: event, said: { accept: "Accepted", tentativelyaccept: "TentativelyAccepted", decline: "Declined" }[how] }); }, () => setState("Outlook did not accept that answer.")); };
  return (
    <div className="invite-card">
      <p><b>{event.title}</b><br />{stamp(event.start)} – {stamp(event.end)}{event.where && ` · ${event.where}`}</p>
      {!event.mine && <p className="answers">{(["accept", "tentativelyaccept", "decline"] as const).map((how) => <button key={how} className="chip" aria-pressed={said === { accept: "Accepted", tentativelyaccept: "TentativelyAccepted", decline: "Declined" }[how]} onClick={() => send(how)}>{{ accept: "Accept", tentativelyaccept: "Maybe", decline: "Decline" }[how]}</button>)} <small>{state || (SAID[said] ? `You answered: ${SAID[said]}` : "Your answer is mailed to the organiser.")}</small></p>}
      {event.join && <p><button className="chip primary" onClick={() => openLink(event.join!)}>Join meeting</button></p>}
    </div>
  );
}
