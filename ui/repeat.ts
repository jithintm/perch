import type { Invite } from "./mail";

/** Names follow Outlook's own event fields, so connecting an account is a direct mapping. */
export type ShowAs = "free" | "tentative" | "busy" | "oof" | "workingElsewhere";
export interface Repeat { every: "daily" | "weekdays" | "weekly" | "monthly" | "yearly"; interval: number; until?: string }
export interface Meeting extends Invite {
  id: string; title: string; mail?: number; mine?: boolean; online?: boolean;
  /** Rooms and equipment, which are invited as such. */
  rooms?: string[];
  showAs?: ShowAs; reminder?: number; isAllDay?: boolean; recurrence?: Repeat; skip?: string[]; seriesId?: string;
  optional?: string[]; responseRequested?: boolean; allowForwarding?: boolean; hideAttendees?: boolean; category?: string; private?: boolean;
}

export const SHOW_AS: [ShowAs, string][] = [["free", "Free"], ["workingElsewhere", "Working elsewhere"], ["tentative", "Tentative"], ["busy", "Busy"], ["oof", "Out of office"]];
/** Minutes before the start; -1 is no reminder. */
export const REMINDERS: [number, string][] = [[-1, "No reminder"], [0, "At the start"], [5, "5 minutes before"], [15, "15 minutes before"], [30, "30 minutes before"], [60, "1 hour before"], [120, "2 hours before"], [720, "12 hours before"], [1440, "1 day before"], [10080, "1 week before"]];

const two = (n: number) => String(n).padStart(2, "0");
export const dayKey = (at: number) => { const d = new Date(at); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };

/** The n-th date of a series, by the calendar, so the wall clock time holds across clock changes. */
function nth(start: number, r: Repeat, n: number): number {
  const d = new Date(start), step = n * Math.max(1, r.interval);
  if (r.every === "daily") d.setDate(d.getDate() + step);
  else if (r.every === "weekly") d.setDate(d.getDate() + 7 * step);
  else if (r.every === "weekdays") { for (let left = n; left > 0;) { d.setDate(d.getDate() + 1); if (d.getDay() % 6) left--; } }
  else {
    const months = d.getMonth() + step * (r.every === "yearly" ? 12 : 1);
    // A series on the 31st lands on the last day of a shorter month.
    const last = new Date(d.getFullYear(), months + 1, 0).getDate();
    d.setFullYear(d.getFullYear(), months, Math.min(d.getDate(), last));
  }
  return d.getTime();
}

/** Every event that starts before `to` and ends after `from`, with each series written out. */
export function expand(list: Meeting[], from: number, to: number): Meeting[] {
  return list.flatMap((e) => {
    if (!e.recurrence) return e.end > from && e.start < to ? [e] : [];
    const out: Meeting[] = [], long = e.end - e.start;
    for (let n = 0; n < 4000; n++) {
      const start = nth(e.start, e.recurrence, n);
      if (start >= to || (e.recurrence.until && dayKey(start) > e.recurrence.until)) break;
      if (start + long > from && !e.skip?.includes(dayKey(start))) out.push({ ...e, id: `${e.id}@${dayKey(start)}`, seriesId: e.id, start, end: start + long });
    }
    return out;
  });
}

/** The first other thing that keeps you busy in that time. A series never clashes with itself. */
export const clash = (all: Meeting[], when: { start: number; end: number }, self: string) => {
  const series = self.split("@")[0];
  return all.find((e) => e.id !== self && e.id !== series && e.seriesId !== series && e.showAs !== "free" && e.start < when.end && e.end > when.start);
};

/** Own events after one is saved. Saving a single date of a series leaves the rest alone. */
export function store(own: Meeting[], event: Meeting, replaces?: string): Meeting[] {
  const rest = own.filter((e) => e.id !== event.id);
  const at = replaces?.split("@")[1];
  return [...(at ? rest.map((e) => (e.id === replaces!.split("@")[0] ? { ...e, skip: [...(e.skip ?? []), at] } : e)) : rest), event];
}
/** Own events after deleting one date (`id@date`) or a whole event or series. */
export function without(own: Meeting[], id: string): Meeting[] {
  const [series, at] = id.split("@");
  if (at) return own.map((e) => (e.id === series ? { ...e, skip: [...(e.skip ?? []), at] } : e));
  return own.filter((e) => e.id !== id && e.seriesId !== id);
}
