/** Chosen people and awaited answers. Both are kept on this Mac and checked while Perch is open. */
import type { Mail } from "./mail";

export interface Follow { key: string; subject: string; since: number; due: number }
/** An answer is anything newer in the conversation that somebody else wrote. */
export const answered = (f: Follow, conversation: Mail[], me: string) => conversation.some((m) => m.at > f.since && m.email !== me && m.folder !== "drafts");
/** Those whose time has come and that nobody has answered, and what is left to wait for. */
export function sift(list: Follow[], now: number, conversation: (key: string) => Mail[], me: string) {
  const waiting = list.filter((f) => !answered(f, conversation(f.key), me));
  return { due: waiting.filter((f) => f.due <= now), left: waiting.filter((f) => f.due > now) };
}
