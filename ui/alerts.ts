import type { Mail } from "./mail";
import type { MailNotices } from "./settings";

export interface Watch {
  /** The newest mail there was when the app caught up; nothing up to then is announced. */
  since: number;
  told: Set<string>;
  mode: MailNotices;
  chosen: string[];
  me: string;
}

/** The mails a check has turned up that are worth a notification. Each is offered once, even if it is moved and gets a new id. */
export function arrivals(got: Mail[], watch: Watch): Mail[] {
  return got.filter((m) => {
    const key = `${m.email} ${m.at} ${m.subject}`;
    if (m.folder !== "inbox" || !m.unread || m.at <= watch.since || m.email === watch.me || watch.told.has(key)) return false;
    watch.told.add(key);
    return watch.mode === "all" || (watch.mode === "chosen" && watch.chosen.includes(m.email));
  });
}

/** The meeting to show across the list: from ten minutes before it starts until ten minutes in. */
export function upNext<E extends Timed & { answer?: string }>(events: E[], now: number, hidden: string[] = []): E | undefined {
  return events
    .filter((e) => !e.isAllDay && e.answer !== "declined" && e.start - 600_000 <= now && now < Math.min(e.end, e.start + 600_000) && !hidden.includes(`${e.id}:${e.start}`))
    .sort((a, b) => a.start - b.start)[0];
}

export interface Due<E> { event: E; key: string; starting: boolean }
interface Timed { id: string | number; start: number; end: number; reminder?: number; join?: string; isAllDay?: boolean }

/** Meetings to speak up about now: at the chosen time before, and again as one with a link begins. */
export function dueMeetings<E extends Timed>(events: E[], now: number, done: string[]): Due<E>[] {
  const out: Due<E>[] = [];
  for (const event of events) {
    const key = `${event.id}:${event.start}`, over = Math.max(event.end, event.start + 60_000) < now;
    if (over) continue;
    const early = event.reminder !== undefined && event.reminder >= 0 && event.start - event.reminder * 60_000 <= now && !done.includes(key);
    const starting = !!event.join && !event.isAllDay && (event.reminder ?? 0) >= 0 && event.start - 60_000 <= now && !done.includes(`${key}:start`)
      // A reminder set for the start itself already says it.
      && !(done.includes(key) && (event.reminder ?? -1) >= 0 && event.reminder! <= 1);
    if (!early && !starting) continue;
    if (early) done.push(key);
    if (starting) done.push(`${key}:start`);
    out.push({ event, key, starting });
  }
  return out;
}
