import { contents, stored } from "./db";
import { add, drop, newIndex, search, type Doc } from "./search";

export type Ask = { build: true } | { add: Doc[] } | { drop: number[] } | { query: string; seq: number };
const index = newIndex();
/** Reads the store itself, in batches, so bodies are never all in memory or copied between threads. */
async function build() {
  const mails = new Map((await stored()).map((m) => [m.id, m]));
  for (let after = -1, batch = await contents(after, 500); batch.length; batch = await contents(after, 500)) {
    add(index, batch.flatMap((c) => { const m = mails.get(c.id); return m && !index.at.has(c.id) ? [{ ...m, text: c.text }] : []; }));
    after = batch[batch.length - 1].id;
  }
}
let built: Promise<void> | undefined;
let last: { query: string; seq: number } | undefined;
const answer = () => last && postMessage({ seq: last.seq, ids: search(index, last.query) });
onmessage = ({ data }: MessageEvent<Ask>) => {
  // A search typed while the index is still filling is answered again once it is complete.
  if ("build" in data) built ??= build().then(() => { answer(); });
  else if ("add" in data) add(index, data.add);
  else if ("drop" in data) drop(index, data.drop);
  else { last = data; answer(); }
};
