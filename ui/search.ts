import type { Full } from "./mail";

export type Doc = Pick<Full, "id" | "from" | "email" | "subject" | "to" | "files" | "text" | "at">;

export const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
const words = (s: string) => fold(s).match(/[\p{L}\p{N}]+/gu) ?? [];

/** Word -> mails holding it, with the weight of the best field it appears in. */
export interface Index { words: Map<string, Map<number, number>>; at: Map<number, number>; seen: Map<number, string> }
export const newIndex = (): Index => ({ words: new Map(), at: new Map(), seen: new Map() });

export function drop(index: Index, ids: number[]) {
  const gone = ids.filter((id) => (index.seen.delete(id), index.at.delete(id)));
  if (gone.length) for (const hits of index.words.values()) for (const id of gone) hits.delete(id);
}
export function add(index: Index, mails: Doc[]) {
  // Mail already indexed as it is costs nothing: a check for new mail hands over the same ones again and again.
  const mark = (m: Doc) => { let h = 0; const all = [m.subject, m.from, m.email, m.to.join(), m.files.join(), m.text].join("\u0000"); for (let i = 0; i < all.length; i++) h = (Math.imul(h, 31) + all.charCodeAt(i)) | 0; return `${m.at} ${all.length} ${h}`; };
  const changed = mails.filter((m) => index.seen.get(m.id) !== mark(m));
  drop(index, changed.filter((m) => index.at.has(m.id)).map((m) => m.id));
  for (const m of changed) {
    index.seen.set(m.id, mark(m));
    index.at.set(m.id, m.at);
    for (const [text, weight] of [[`${m.from} ${m.email}`, 5], [`${m.subject} ${m.to.join(" ")}`, 4], [m.files.join(" "), 3], [m.text.slice(0, 6000), 1]] as const) {
      for (const w of words(text)) {
        let hits = index.words.get(w);
        if (!hits) index.words.set(w, (hits = new Map()));
        if ((hits.get(m.id) ?? 0) < weight) hits.set(m.id, weight);
      }
    }
  }
}
export function buildIndex(mails: Doc[]): Index {
  const index = newIndex();
  add(index, mails);
  return index;
}

/** One edit apart: a wrong, missing, extra or swapped letter. */
function near(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const x = a.slice(i), y = b.slice(i);
  return x.slice(1) === y.slice(1) || x.slice(1) === y || x === y.slice(1) || (x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2));
}
/** How well a typed word matches a stored one, 0 to 1. Typos count only from four letters. */
export function quality(typed: string, word: string): number {
  if (word === typed) return 1;
  if (word.startsWith(typed)) return 0.8;
  if (typed.length >= 3 && word.includes(typed)) return 0.5;
  if (typed.length >= 4 && (near(typed, word) || [-1, 0, 1].some((d) => near(typed, word.slice(0, typed.length + d))))) return 0.4;
  return 0;
}

/** Ids of mails matching every typed word, best first, newer breaking near ties. Null for an empty query. */
export function search(index: Index, query: string, now = Date.now()): number[] | null {
  const typed = words(query);
  if (!typed.length) return null;
  let total: Map<number, number> | null = null;
  for (const t of typed) {
    const found = new Map<number, number>();
    for (const [word, hits] of index.words) {
      const q = quality(t, word);
      if (!q) continue;
      // A literal match outranks any typo match, whatever field each is in.
      const literal = q >= 0.5 ? 100 : 0;
      for (const [id, weight] of hits) if ((found.get(id) ?? 0) < literal + q * weight) found.set(id, literal + q * weight);
    }
    if (total) {
      for (const [id, score] of total) {
        const more = found.get(id);
        if (more === undefined) total.delete(id);
        else total.set(id, score + more);
      }
    } else total = found;
  }
  const rank = (id: number) => total!.get(id)! + 2 / (1 + (now - index.at.get(id)!) / 6.048e8);
  return [...total!.keys()].map((id) => [rank(id), id] as const).sort((a, b) => b[0] - a[0] || index.at.get(b[1])! - index.at.get(a[1])!).map(([, id]) => id);
}
