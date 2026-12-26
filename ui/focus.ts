import type { Mail } from "./mail";

/** Where the user has put a sender, which always beats the guess. */
export type Choices = Record<string, "focused" | "other">;
export const AUTOMATED = /^(news|newsletter|offers|deals|no-?reply|do-?not-?reply|notifications?|alerts?|digest|marketing|updates)[+.@-]/i;

/** Newsletters and machine mail go to Other. Once connected, Outlook's own sorting replaces the guess. */
export const isOther = (m: Mail, choices: Choices) => (choices[m.email] ? choices[m.email] === "other" : m.other ?? AUTOMATED.test(m.email));

/** Pinned first, then one entry per conversation in the order its newest mail appears. */
export function conversations(mails: Mail[]): Mail[][] {
  const groups = new Map<number, Mail[]>();
  for (const m of mails) {
    const g = groups.get(m.thread);
    if (g) g.push(m);
    else groups.set(m.thread, [m]);
  }
  return [...groups.values()].sort((a, b) => Number(b.some((m) => m.pinned)) - Number(a.some((m) => m.pinned)));
}

/** Who is in a conversation, in the order they joined it: one full name, or first names. */
export function participants(mails: Mail[], me: string): string {
  const names = new Map<string, string>();
  for (const m of [...mails].sort((a, b) => a.at - b.at)) if (!names.has(m.email)) names.set(m.email, m.email === me ? "You" : m.from);
  const list = [...names.values()];
  if (list.length === 1) return list[0];
  const short = list.map((n) => n.split(" ")[0]);
  return short.length > 3 ? `${short.slice(0, 3).join(", ")} +${short.length - 3}` : short.join(", ");
}
