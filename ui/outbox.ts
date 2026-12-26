/* Changes made while Outlook could not be reached. One entry a mail: what the server last had, and what it should have. */
import type { Mail } from "./mail";

export type State = Pick<Mail, "unread" | "flagged" | "folder" | "categories" | "importance">;
export interface Pending { rid: string; at: number; from: State; to: State; drop?: boolean }

export const stateOf = ({ unread, flagged, folder, categories, importance }: Mail): State => ({ unread, flagged, folder, categories, importance });
const same = (a: State, b: State) => a.unread === b.unread && a.flagged === b.flagged && a.folder === b.folder && String(a.categories ?? []) === String(b.categories ?? []) && (a.importance ?? "") === (b.importance ?? "");
/** The errors after which trying again is right: the request never left, or its answer was lost. */
export const retriable = (error: unknown) => error === "offline" || error === "lost";

/** Outlook is busy or out of reach, which is not a refusal: what was asked is kept and asked again. */
export const transient = (error: unknown) => retriable(error) || /^(429|5\d\d)\b|ErrorServerBusy|ErrorTimeoutExpired|ErrorInternalServerTransientError/.test(String(error));

/** Adds a change. A later one keeps the first starting point, so a change that was undone cancels out. */
export function hold(list: Pending[], rid: string, before: Mail, after: Mail): Pending[] {
  const was = list.find((p) => p.rid === rid), rest = list.filter((p) => p.rid !== rid);
  const next = { rid, at: after.at, from: was?.from ?? stateOf(before), to: stateOf(after) };
  return same(next.from, next.to) ? rest : [...rest, next];
}
/** Lays what is waiting over mail as the server has it. */
export function overlay(mails: Mail[], list: Pending[], rid: (id: number) => string | undefined): Mail[] {
  if (!list.length) return mails;
  const by = new Map(list.map((p) => [p.rid, p]));
  return mails.flatMap((m) => {
    const p = by.get(rid(m.id) ?? "");
    return !p ? [m] : p.drop ? [] : [{ ...m, ...p.to }];
  });
}
