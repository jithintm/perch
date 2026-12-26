import { sample, type Content, type Full, type Mail } from "./mail";
import { talks } from "./talks";

/** Mail kept on this Mac, so the app opens without waiting for a server. Not encrypted: sample data only so far. */
const done = <T>(r: IDBRequest<T>) => new Promise<T>((ok, fail) => { r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error); });
const finished = (tx: IDBTransaction) => new Promise<void>((ok, fail) => { tx.oncomplete = () => ok(); tx.onerror = () => fail(tx.error); });
let db: Promise<IDBDatabase> | undefined;
function open() {
  return (db ??= new Promise((ok, fail) => {
    const r = indexedDB.open("letterbox", 3);
    r.onupgradeneeded = () => {
      for (const name of [...r.result.objectStoreNames]) r.result.deleteObjectStore(name);
      r.result.createObjectStore("mail", { keyPath: "id" });
      r.result.createObjectStore("content", { keyPath: "id" });
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  }));
}
/** Saves list fields, and bodies too when they are given. */
export async function save(mails: Mail[], contents: Content[] = []) {
  const tx = (await open()).transaction(["mail", "content"], "readwrite");
  for (const m of mails) tx.objectStore("mail").put(m);
  for (const c of contents) tx.objectStore("content").put(c);
  await finished(tx);
}
export async function remove(id: number) {
  const tx = (await open()).transaction(["mail", "content"], "readwrite");
  tx.objectStore("mail").delete(id);
  tx.objectStore("content").delete(id);
  await finished(tx);
}
let elsewhere: ((id: number) => Promise<Content>) | undefined;
/** A connected account fetches bodies from the server and keeps none on disk. */
export const readFrom = (fetch: typeof elsewhere) => { elsewhere = fetch; };
export async function content(id: number): Promise<Content> {
  if (elsewhere) return elsewhere(id);
  return (await done((await open()).transaction("content").objectStore("content").get(id))) ?? { id, text: "" };
}
/** Bodies in id order, a batch at a time. */
export async function contents(after: number, count: number): Promise<Content[]> {
  return done((await open()).transaction("content").objectStore("content").getAll(IDBKeyRange.lowerBound(after, true), count));
}
export const split = ({ text, html, ...mail }: Full): [Mail, Content] => [mail, { id: mail.id, text, html }];
/** What is already on disk. The search thread uses this: it has no localStorage, so it must not go through `load`. */
export const stored = async (): Promise<Mail[]> => done((await open()).transaction("mail").objectStore("mail").getAll());
/** Newest first, without bodies. An empty store is filled with sample mail. */
export async function load(seed = 12_000): Promise<Mail[]> {
  let mails: Mail[] = await done((await open()).transaction("mail").objectStore("mail").getAll());
  if (!mails.length) {
    const made = sample(seed).map(split);
    mails = made.map((p) => p[0]);
    await save(mails, made.map((p) => p[1]));
  }
  // The threaded conversations came later: they are added beside what is there, once, without wiping anything.
  if (!localStorage.getItem("talks-added")) {
    const have = new Set(mails.map((m) => m.id));
    const made = talks().filter((t) => !have.has(t.id)).map(split);
    await save(made.map((p) => p[0]), made.map((p) => p[1]));
    mails.push(...made.map((p) => p[0]));
    localStorage.setItem("talks-added", "1");
  }
  return mails.sort((a, b) => b.at - a.at);
}
