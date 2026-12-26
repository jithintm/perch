import type { Pending } from "./outbox";
import type { Predicates, Rule } from "./rules";
/**
 * The real mailbox. The token never reaches this side: requests go through Rust, which makes only the changes it lists.
 * What is kept on disk is the list and the calendar, sealed with a key from the Keychain.
 */
import { invoke } from "@tauri-apps/api/core";
import { asOffered, split, textOf, type Draft } from "./draft";
import { previewOf, type Content, type Mail } from "./mail";
import type { Meeting, ShowAs } from "./repeat";

export const LIVE = typeof localStorage !== "undefined" && localStorage.getItem("account") === "outlook";

interface Who { EmailAddress?: { Name?: string; Address?: string } }
export interface Remote {
  Id: string; ConversationId?: string; Subject?: string; BodyPreview?: string; From?: Who; ReplyTo?: Who[]; ToRecipients?: Who[]; CcRecipients?: Who[]; ParentFolderId?: string;
  ReceivedDateTime?: string; IsRead?: boolean; Flag?: { FlagStatus?: string }; Importance?: string; HasAttachments?: boolean; InferenceClassification?: string; Categories?: string[];
}
export interface Kept { m: Mail; rid: string; cid: string }

/** Outlook calls its six colours "Blue category". Names people chose themselves are left exactly as they are. */
const shown = (c: string) => c.replace(/^(Blue|Green|Orange|Purple|Red|Yellow) category$/i, "$1");
const wire = (c: string) => (/^(Blue|Green|Orange|Purple|Red|Yellow)$/i.test(c) ? `${c} category` : c);

/** Outlook names things with long strings and the app with numbers: one mapper per session keeps them matched. */
export function mapper() {
  const mails = new Map<string, number>(), threads = new Map<string, number>(), remote = new Map<number, string>(), conversation = new Map<number, string>();
  let last = 0;
  const number = (map: Map<string, number>, key: string) => { let n = map.get(key); if (n === undefined) map.set(key, (n = map.size + 1)); return n; };
  const id = (rid: string) => { let n = mails.get(rid); if (n === undefined) mails.set(rid, (n = ++last)); remote.set(n, rid); return n; };
  const thread = (cid: string) => { const n = number(threads, cid); conversation.set(n, cid); return n; };
  /** A mail that was moved or made here is known by a new name and keeps its number. */
  const bind = (n: number, rid: string) => { const old = remote.get(n); if (old) mails.delete(old); mails.set(rid, n); remote.set(n, rid); };
  const addresses = (list: Who[] = []) => list.map((w) => w.EmailAddress?.Address ?? "").filter(Boolean);
  const mail = (r: Remote, folder: string): Mail => ({
    id: id(r.Id), thread: thread(r.ConversationId ?? r.Id), folder,
    from: r.From?.EmailAddress?.Name || r.From?.EmailAddress?.Address || "(no sender)", email: (r.From?.EmailAddress?.Address ?? "").toLowerCase(),
    to: addresses(r.ToRecipients), cc: addresses(r.CcRecipients), subject: r.Subject || "(no subject)", preview: previewOf(r.BodyPreview ?? ""),
    at: Date.parse(r.ReceivedDateTime ?? "") || 0, unread: r.IsRead === false, flagged: r.Flag?.FlagStatus === "Flagged",
    important: r.Importance === "High", files: r.HasAttachments ? ["Attachment"] : [], other: r.InferenceClassification === "Other",
    categories: (r.Categories ?? []).map(shown), ...(r.ReplyTo?.length ? { replyTo: addresses(r.ReplyTo) } : {}),
  });
  const restore = (k: Kept): Mail => ({ ...k.m, id: id(k.rid), thread: thread(k.cid) });
  const keep = (m: Mail): Kept[] => { const rid = remote.get(m.id); return rid ? [{ m, rid, cid: conversation.get(m.thread) ?? rid }] : []; };
  /** A draft written here gets a number of its own before the server has heard of it. */
  const adopt = (n: number, rid: string) => { bind(n, rid); };
  /** Drafts are kept with the server's names for what they point at, and get this session's numbers back. */
  const pack = (d: Draft): Draft => ({ ...d, origin: remote.get(d.id), ...(d.source ? { source: { ...d.source, rid: remote.get(d.source.id) } } : {}) });
  const unpack = (d: Draft): Draft => ({
    ...d, id: d.origin ? id(d.origin) : d.id,
    ...(d.source ? { source: { ...d.source, id: d.source.rid ? id(d.source.rid) : -1 } } : {}),
    // One that was on its way when the app closed is never sent again by itself.
    ...(d.sending ? { sendAt: undefined } : {}),
  });
  return { mail, restore, keep, pack, unpack, adopt, bind, remote: (n: number) => remote.get(n), of: (rid: string) => id(rid), known: (rid: string) => mails.get(rid), conversation: (n: number) => conversation.get(n) };
}
export const ids = mapper();

let connecting: Promise<void> | undefined;
export const connect = (quiet = true) => (connecting ??= invoke<void>("outlook_connect", { quiet }).finally(() => { connecting = undefined; }));
/** Signs in again once when the session has ended. A request refused that way was not carried out, so it is safe to repeat. */
async function call(command: "outlook_get" | "outlook_write" | "outlook_action", args: Record<string, unknown>): Promise<string> {
  for (let tried = 0, signed = false; ; ) {
    try { return await invoke<string>(command, args); }
    catch (error) {
      if (error === "401" && !signed) { signed = true; await connect(); }
      // Asked too much at once: nothing was done, so asking again a little later is safe.
      else if (String(error).startsWith("429") && tried < 3) await new Promise((ok) => setTimeout(ok, 1000 * 3 ** tried++));
      else throw error;
    }
  }
}
const get = async <T>(path: string): Promise<T> => JSON.parse(await call("outlook_get", { path }));
async function write<T = { Id: string }>(method: "POST" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<T> {
  const text = await call("outlook_write", { method, path, body: body === undefined ? null : JSON.stringify(body) });
  return (text ? JSON.parse(text) : {}) as T;
}
const at = (id: string) => encodeURIComponent(id);
/** A handful of changes at a time, however many mails were picked. */
let running = 0;
const waiting: (() => void)[] = [];
async function slot<T>(work: () => Promise<T>): Promise<T> {
  while (running >= 4) await new Promise<void>((go) => waiting.push(go));
  running++;
  try { return await work(); }
  finally { running--; waiting.shift()?.(); }
}
/** Outlook on the web's own ids are the REST ones in the other base64 alphabet. */
export const webId = (rest: string) => rest.replace(/-/g, "/").replace(/_/g, "+");
export const restId = (web: string) => web.replace(/\//g, "-").replace(/\+/g, "_");
interface Answer { Body: { ResponseMessages: { Items: { Items?: { ItemId?: { Id: string } }[] }[] } } }
const action = async (name: "UpdateItem" | "MoveItem" | "DeleteItem", body: Record<string, unknown>): Promise<Answer> =>
  slot(async () => JSON.parse(await call("outlook_action", { action: name, body: JSON.stringify({
    __type: `${name}JsonRequest:#Exchange`,
    Header: { __type: "JsonRequestHeaders:#Exchange", RequestServerVersion: "V2018_01_08" },
    Body: { __type: `${name}Request:#Exchange`, ...body },
  }) })));
const item = (id: number) => ({ __type: "ItemId:#Exchange", Id: webId(rid(id)) });
const rid = (id: number) => { const r = ids.remote(id); if (!r) throw "That mail is not on the server."; return r; };

const FIELDS = "Id,ConversationId,Subject,BodyPreview,From,ReplyTo,ToRecipients,CcRecipients,ReceivedDateTime,IsRead,Flag,Importance,HasAttachments,InferenceClassification,Categories,ParentFolderId";
const FOLDERS = [["inbox", "inbox", 1000], ["sentitems", "sent", 300], ["drafts", "drafts", 100], ["archive", "archive", 300], ["junkemail", "junk", 100], ["deleteditems", "deleted", 200]] as const;
const PAGE = 100;
const page = async (remote: string, folder: string, skip: number) =>
  (await get<{ value: Remote[] }>(`/MailFolders/${remote}/messages?$top=${PAGE}&$skip=${skip}&$orderby=ReceivedDateTime%20desc&$select=${FIELDS}`)).value.map((r) => ids.mail(r, folder));

/** The app's folder ids against the server's names for them. Own folders are "o:" followed by theirs. */
const named: Record<string, string> = { inbox: "inbox", sent: "sentitems", drafts: "drafts", archive: "archive", junk: "junkemail", deleted: "deleteditems" };
const folderOf = new Map<string, string>(), folderId = new Map<string, string>();
export const destination = (folder: string) => folderId.get(folder);

interface RemoteFolder { Id: string; DisplayName: string; ChildFolderCount?: number }
export interface OwnFolder { id: string; name: string }
export async function ownFolders(): Promise<OwnFolder[]> {
  const known = new Set<string>();
  await Promise.all(Object.entries(named).map(async ([app, server]) => {
    try { const f = await get<RemoteFolder>(`/MailFolders/${server}?$select=Id`); known.add(f.Id); folderOf.set(f.Id, app); folderId.set(app, f.Id); } catch { /* an account without it */ }
  }));
  const out: OwnFolder[] = [];
  const walk = async (path: string, prefix: string, depth: number) => {
    for (const f of (await get<{ value: RemoteFolder[] }>(`${path}?$top=100&$select=Id,DisplayName,ChildFolderCount`)).value) {
      const name = prefix + f.DisplayName;
      if (!known.has(f.Id) && !["Outbox", "Conversation History"].includes(f.DisplayName)) { out.push({ id: `o:${f.Id}`, name }); folderOf.set(f.Id, `o:${f.Id}`); folderId.set(`o:${f.Id}`, f.Id); }
      if (f.ChildFolderCount && depth < 2) await walk(`/MailFolders/${at(f.Id)}/childfolders`, `${name} / `, depth + 1);
    }
  };
  await walk("/MailFolders", "", 0);
  return out;
}

/** Signs in, then hands over mail a page at a time: the newest of the inbox first, the other folders side by side. */
export async function sync(who: (address: string) => void, got: (mails: Mail[]) => void, folders: (own: OwnFolder[]) => void, complete: (folder: string, seen: Mail[], all: boolean) => void, say: (status: string) => void, quiet = false) {
  say("Signing in… If the window shows your mail, open any message.");
  await connect(quiet);
  let count = 0;
  const missed: string[] = [];
  const seenIn = new Map<string, Mail[]>();
  const take = (folder: string, mails: Mail[]) => {
    seenIn.set(folder, [...(seenIn.get(folder) ?? []), ...mails]);
    got(mails);
    say(`Fetching… ${(count += mails.length).toLocaleString()} mails`);
    // Sent mail carries the address this person writes from, which can differ from the sign-in name.
    if (folder === "sent" && mails[0]?.email) who(mails[0].email);
  };
  const first = page("inbox", "inbox", 0).then((mails) => { take("inbox", mails); return mails.length; });
  // Who this is helps with "You" and reply-all, but mail loads without it.
  void get<{ EmailAddress?: string }>("").then((me) => { if (me.EmailAddress) who(me.EmailAddress.toLowerCase()); }, () => {});
  const named_ = ownFolders().then((own) => { folders(own); return own; }, (error) => { missed.push(`your folders (${String(error).slice(0, 40)})`); return [] as OwnFolder[]; });
  // With no way through at all this has not synced, and is tried again: counting it as done would leave the folders unknown.
  const [firstCount, own] = await Promise.all([first.catch((error) => { if (error === "offline") throw error; return -1; }), named_]);
  const jobs = [...FOLDERS, ...own.map((f) => [at(f.id.slice(2)), f.id, 200] as const)];
  const one = async ([remote, folder, most]: (typeof jobs)[number]) => {
    try {
      let all = false;
      // Read until a page comes back empty: the server may give fewer than were asked for.
      for (let skip = folder === "inbox" && firstCount > 0 ? firstCount : 0; skip < most;) {
        const mails = await page(remote, folder, skip);
        if (!mails.length) { all = true; break; }
        take(folder, mails);
        skip += mails.length;
      }
      complete(folder, seenIn.get(folder) ?? [], all);
    } catch (error) { missed.push(`${folder.startsWith("o:") ? "a folder" : folder} (${String(error).slice(0, 40)})`); }
  };
  let next = 0;
  await Promise.all([0, 1, 2].map(async () => { while (next < jobs.length) await one(jobs[next++]); }));
  say(missed.length ? `Could not fetch ${missed.join(", ")}` : "Up to date");
}
/** Mail further back than the first fetch went, asked for when the end of the list is reached. */
export async function older(folder: string, have: number): Promise<Mail[]> {
  const there = folderId.get(folder);
  return there ? page(at(there), folder, have) : [];
}
export const newest = () => page("inbox", "inbox", 0);
/** The inbox after a check: what is newer than the page's oldest mail but missing from it has left the inbox. */
export function merge(old: Mail[], got: Mail[], checked = false, busy: Set<number> = new Set()): Mail[] {
  const fresh = got.filter((m) => !busy.has(m.id)), next = new Map(fresh.map((m) => [m.id, m]));
  const oldest = checked && got.length ? Math.min(...got.map((m) => m.at)) : Infinity;
  const have = new Map(old.map((m) => [m.id, m]));
  const gone = checked && old.some((m) => !next.has(m.id) && !busy.has(m.id) && m.folder === "inbox" && m.at > oldest);
  // Pinned and snoozed are only known here, so the server's copy must not wipe them.
  if (!gone && fresh.every((m) => { const was = have.get(m.id); return was && JSON.stringify({ ...m, pinned: was.pinned, snoozed: was.snoozed, later: was.later }) === JSON.stringify(was); })) return old;
  return [
    ...old.filter((m) => !next.has(m.id) && (busy.has(m.id) || !(m.folder === "inbox" && m.at > oldest))),
    ...fresh.map((m) => ({ ...m, pinned: have.get(m.id)?.pinned, snoozed: have.get(m.id)?.snoozed, later: have.get(m.id)?.later })),
  ].sort((a, b) => b.at - a.at);
}

/* Bodies: the last few in memory, the rest sealed on disk, the server only for what neither has. */
const bodies = new Map<number, Content>();
const hold_ = (c: Content) => {
  bodies.delete(c.id);
  bodies.set(c.id, c);
  if (bodies.size > 200) bodies.delete(bodies.keys().next().value!);
};
export const remember = (c: Content) => hold_(c);
/** For a draft, which may have been changed elsewhere: asked for afresh, not read from here. */
const stale = new Set<number>();
export const forget = (id: number) => { bodies.delete(id); stale.add(id); };
export const inMemory = (id: number) => bodies.has(id);
export async function body(id: number): Promise<Content> {
  const known = bodies.get(id), remote = ids.remote(id);
  if (known || !remote) return known ?? { id, text: "" };
  try {
    const kept = stale.delete(id) ? null : await invoke<string | null>("body_get", { id: remote }).catch(() => null);
    if (kept) { const made = { ...(JSON.parse(kept) as Content), id }; hold_(made); return made; }
    type Got = { Body?: { ContentType?: string; Content?: string }; Event?: { Id?: string } };
    // A meeting request also names its event; an account or mail where that can't be asked is read plainly.
    const { Body, Event } = await get<Got>(`/messages/${at(remote)}?$select=Body&$expand=Microsoft.OutlookServices.EventMessage/Event($select=Id)`).catch(() => get<Got>(`/messages/${at(remote)}?$select=Body`));
    let raw = Body?.Content ?? "";
    const html = Body?.ContentType === "HTML";
    if (html && /src=["']cid:/i.test(raw)) raw = await inline(remote, raw).catch(() => raw);
    const made: Content = { id, text: html ? textOf(raw.replace(/<(style|script|head)\b[\s\S]*?<\/\1>/gi, "")) : raw, ...(html && { html: raw }), ...(Event?.Id && { eventId: Event.Id }) };
    hold_(made);
    void invoke("body_put", { id: remote, data: JSON.stringify(made) }).catch(() => {});
    return made;
  } catch { return { id, text: "Could not fetch this mail. Open it again to retry." }; }
}
/** Pictures that travel inside the mail are put where the text points at them. Ordinary picture types only. */
async function inline(remote: string, html: string) {
  type File = { Id: string; ContentId?: string; ContentType?: string; ContentBytes?: string; Size?: number };
  const picture = /^image\/(png|jpe?g|gif|webp)$/i;
  // Listed first without their bytes, so a large file beside the pictures is never downloaded here.
  const { value } = await get<{ value: File[] }>(`/messages/${at(remote)}/attachments?$select=ContentType,Size`);
  const found = new Map<string, string>();
  await Promise.all(value.filter((a) => picture.test(a.ContentType ?? "") && (a.Size ?? 0) < 2_000_000).slice(0, 20).map(async (one) => {
    const a = await get<File>(`/messages/${at(remote)}/attachments/${at(one.Id)}`);
    if (a.ContentId && a.ContentBytes) found.set(a.ContentId.replace(/^<|>$/g, ""), `data:${one.ContentType};base64,${a.ContentBytes}`);
  }));
  return html.replace(/(src=["'])cid:([^"']+)/gi, (all, lead: string, cid: string) => (found.has(cid) ? lead + found.get(cid) : all));
}
/** The meeting a request in the mail is about, as it stands now. */
export async function meetingOf(event: string): Promise<{ meeting: Meeting; said: string }> {
  const e = await get<RemoteEvent & { ResponseStatus?: { Response?: string } }>(`/events/${at(event)}`);
  return { meeting: meeting(e), said: e.ResponseStatus?.Response ?? "" };
}
/** Fetches ahead of being asked, a few at a time and never marking anything read. A newer request replaces the last. */
let ahead = 0;
export async function prefetch(wanted: number[]) {
  const turn = ++ahead, list = wanted.filter((id) => !bodies.has(id));
  await Promise.all([0, 1].map(async (worker) => {
    for (let i = worker; i < list.length && turn === ahead; i += 2) await body(list[i]);
  }));
}
export const prune = () => void invoke("body_prune").catch(() => {});

/** Full text, searched by the server. */
export async function find(query: string): Promise<Mail[]> {
  const q = query.replace(/["\\]/g, " ").trim();
  if (!q) return [];
  const { value } = await get<{ value: Remote[] }>(`/messages?$search=${encodeURIComponent(`"${q}"`)}&$top=50&$select=${FIELDS}`);
  return value.map((r) => ids.mail(r, folderOf.get(r.ParentFolderId ?? "") ?? "archive"));
}

/* Changes. Those to one mail are made in the order asked, since a move gives it a new name. */
const queue = new Map<number, Promise<unknown>>();
export const busy = new Set<number>();
function inTurn<T>(id: number, work: () => Promise<T>): Promise<T> {
  busy.add(id);
  const next = (queue.get(id) ?? Promise.resolve()).catch(() => {}).then(work);
  queue.set(id, next);
  void next.catch(() => {}).finally(() => { if (queue.get(id) === next) { queue.delete(id); busy.delete(id); } });
  return next;
}
/** Sends what differs between two states of a mail. */
export const push = (before: Mail, after: Mail) => inTurn(after.id, async () => {
  const set = (field: string, value: unknown) => ({ __type: "SetItemField:#Exchange", Path: { __type: "PropertyUri:#Exchange", FieldURI: field }, Item: { __type: "Message:#Exchange", [field]: value } });
  const updates = [
    ...(before.unread !== after.unread ? [set("IsRead", !after.unread)] : []),
    ...(before.flagged !== after.flagged ? [set("Flag", { __type: "FlagType:#Exchange", FlagStatus: after.flagged ? "Flagged" : "NotFlagged" })] : []),
    ...(String(before.categories ?? []) !== String(after.categories ?? []) ? [set("Categories", (after.categories ?? []).map(wire))] : []),
  ];
  if ((before.importance ?? "") !== (after.importance ?? "")) updates.push(set("Importance", after.importance === "high" ? "High" : after.importance === "low" ? "Low" : "Normal"));
  if (updates.length) await action("UpdateItem", { ConflictResolution: "AlwaysOverwrite", MessageDisposition: "SaveOnly", ItemChanges: [{ __type: "ItemChange:#Exchange", ItemId: item(after.id), Updates: updates }] });
  if (before.folder !== after.folder) {
    const to = destination(after.folder);
    if (!to) throw "That folder exists only on this Mac.";
    // What names the mail itself, wherever it is filed. Read before the move, while the old id still works.
    const own = (await get<{ InternetMessageId?: string }>(`/messages/${at(rid(after.id))}?$select=InternetMessageId`).catch(() => ({}) as { InternetMessageId?: string })).InternetMessageId;
    const answer = await action("MoveItem", { ToFolderId: { __type: "TargetFolderId:#Exchange", BaseFolderId: { __type: "FolderId:#Exchange", Id: webId(to) } }, ItemIds: [item(after.id)], ReturnNewItemIds: true });
    const moved = answer.Body.ResponseMessages.Items[0]?.Items?.[0]?.ItemId?.Id;
    if (moved) {
      // The move answers with a short form of the new id and listings use the long one, so the mail is looked up
      // where it went, or the next check would take it for another.
      let now = restId(moved);
      try {
        // A span, not one instant: the server keeps finer times than it shows.
        const stamp = (t: number) => new Date(t).toISOString().slice(0, 19) + "Z";
        const span = `ReceivedDateTime%20ge%20${stamp(after.at - 2000)}%20and%20ReceivedDateTime%20le%20${stamp(after.at + 2000)}`;
        const { value } = await get<{ value: { Id: string; InternetMessageId?: string }[] }>(`/MailFolders/${at(to)}/messages?$filter=${span}&$select=Id,InternetMessageId`);
        now = (own ? value.find((r) => r.InternetMessageId === own)?.Id : undefined) ?? now;
      } catch { /* the short one still works for changes */ }
      ids.bind(after.id, now);
    }
  }
});
/** To Deleted, or from there for good. */
export const destroy = (id: number, forGood: boolean) => inTurn(id, async () => {
  await action("DeleteItem", { DeleteType: forGood ? "SoftDelete" : "MoveToDeletedItems", SendMeetingCancellations: "SendToNone", AffectedTaskOccurrences: "AllOccurrences", ItemIds: [item(id)] });
});

/* Writing and sending. Drafts are kept on this Mac: the sign-in may send, but not save a draft on the server. */
const held = new Map<number, Map<string, string>>();
const LIMIT = 3_000_000;
export async function hold(draft: number, file: File) {
  const already = [...(held.get(draft)?.values() ?? [])].reduce((n, data) => n + data.length * 0.75, 0);
  if (already + file.size > LIMIT) throw `${file.name} takes the files over 3 MB together, which is more than can be sent yet.`;
  const data = await new Promise<string>((ok, fail) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1] ?? ""); r.onerror = () => fail("Could not read the file."); r.readAsDataURL(file); });
  const files = held.get(draft) ?? new Map<string, string>();
  files.set(file.name, data);
  held.set(draft, files);
}
/** The files chosen for an unsent mail are kept with it, so a scheduled send still has them after a restart. */
const filesOf = (draft: number) => [...(held.get(draft) ?? [])];
const people = (s: string) => split(s).map((Address) => ({ EmailAddress: { Address } }));
export const fields = (d: Draft) => ({
  Subject: d.subject, Body: { ContentType: "HTML", Content: d.html }, ToRecipients: people(d.to), CcRecipients: people(d.cc), BccRecipients: people(d.bcc),
  Importance: d.importance === "high" ? "High" : d.importance === "low" ? "Low" : "Normal", IsReadReceiptRequested: !!d.receipt,
});
const ANSWER = { reply: "reply", all: "replyall", forward: "forward" } as const;
/** "Attachment" stands for files that are on the server and not here. Only a forward takes them along. */
export function attachedProblem(d: Draft, have: Set<string>): string | undefined {
  const forward = d.source?.how === "forward";
  if (forward && d.source!.files.length && !d.source!.files.every((f) => d.files.includes(f))) return "A forward takes all the original's files with it. To send without them, write a new mail.";
  const carried = new Set(forward ? d.source!.files : []);
  const lost = d.files.filter((f) => !carried.has(f) && !have.has(f));
  return lost.length ? `${lost.join(", ")} is not here to send. Remove it and attach the file again.` : undefined;
}
export const send = (d: Draft) => inTurn(d.id, async () => {
  const have = held.get(d.id) ?? new Map<string, string>();
  // Never send without a file the writer believes is there.
  const problem = attachedProblem(d, new Set(have.keys()));
  if (problem) throw problem;
  const files = d.files.flatMap((Name) => { const ContentBytes = have.get(Name); return ContentBytes === undefined ? [] : [{ "@odata.type": "#Microsoft.OutlookServices.FileAttachment", Name, ContentBytes }]; });
  const message = { ...fields(d), ...(files.length ? { Attachments: files } : {}) };
  const original = d.source && ids.remote(d.source.id);
  if (d.source && !original) throw "The mail this answers can't be found. Start the reply again from that mail.";
  // Answering through the original keeps the conversation together. The server adds its own recipients there, so one
  // whose recipients were changed goes as a new mail instead.
  if (original && asOffered(d)) await write("POST", `/messages/${at(original)}/${ANSWER[d.source!.how]}`, { Message: message });
  else await write("POST", "/sendmail", { Message: message, SaveToSentItems: true });
  held.delete(d.id);
});
/** A cheap question asked before a send, so that one is not started with no way through. */
export const reachable = () => call("outlook_get", { path: "/MailFolders/inbox?$select=Id" });
export const sent = () => page("sentitems", "sent", 0);
/** The newest of one folder, asked for when it is opened. */
export async function refresh(folder: string): Promise<Mail[]> {
  const there = folderId.get(folder);
  return there && folder !== "drafts" ? page(at(there), folder, 0) : [];
}

/** A body that has really been fetched: never the "could not fetch" notice, which must not end up in a draft. */
export async function fetched(id: number): Promise<Content> {
  const got = await body(id);
  if (ids.remote(id) && !bodies.has(id)) throw "Could not fetch that mail.";
  return got;
}
/** What a draft made in Outlook holds beyond the list. */
export async function draftExtras(id: number): Promise<Pick<Draft, "bcc" | "importance" | "receipt">> {
  const d = await get<{ BccRecipients?: Who[]; Importance?: string; IsReadReceiptRequested?: boolean }>(`/messages/${at(rid(id))}?$select=BccRecipients,Importance,IsReadReceiptRequested`);
  return { bcc: (d.BccRecipients ?? []).map((w) => w.EmailAddress?.Address).filter(Boolean).join(", "), importance: d.Importance === "High" ? "high" : d.Importance === "Low" ? "low" : undefined, receipt: d.IsReadReceiptRequested };
}
export const eventNotes = async (id: string) => textOf((await get<{ Body?: { Content?: string } }>(`/events/${at(id)}?$select=Body`)).Body?.Content?.replace(/<(style|script|head)\b[\s\S]*?<\/\1>/gi, "") ?? "");

export interface Attached { Id: string; Name: string; Size: number }
export const attachments = async (id: number) => (await get<{ value: Attached[] }>(`/messages/${at(rid(id))}/attachments?$select=Name,Size`)).value;
async function attachment(id: number, which: string) {
  const a = await get<{ Name: string; ContentBytes?: string }>(`/messages/${at(rid(id))}/attachments/${at(which)}`);
  if (a.ContentBytes === undefined) throw "This kind of attachment can't be opened yet.";
  return { name: a.Name, data: a.ContentBytes };
}
export const previewAttached = async (id: number, which: string) => { await invoke("preview_attachment", await attachment(id, which)); };
export async function saveAttached(id: number, which: string): Promise<string> {
  const a = await attachment(id, which);
  return invoke<string>("save_attachment", a);
}

/** Where a mailing list says to leave it: a web page to open, or an address to write to. */
export async function unsubscribeLink(id: number): Promise<string | undefined> {
  const { InternetMessageHeaders = [] } = await get<{ InternetMessageHeaders?: { Name: string; Value: string }[] }>(`/messages/${at(rid(id))}?$select=InternetMessageHeaders`);
  const links = [...(InternetMessageHeaders.find((h) => h.Name.toLowerCase() === "list-unsubscribe")?.Value.matchAll(/<([^>]+)>/g) ?? [])].map((m) => m[1]);
  return links.find((l) => l.startsWith("https:")) ?? links.find((l) => l.startsWith("mailto:"));
}

/* Calendar. */
interface Stamp { DateTime: string; TimeZone?: string }
export interface RemoteEvent {
  Id: string; Subject?: string; Start: Stamp; End: Stamp; Location?: { DisplayName?: string }; Organizer?: Who; IsOrganizer?: boolean; Attendees?: (Who & { Type?: string })[];
  ShowAs?: string; IsAllDay?: boolean; OnlineMeetingUrl?: string | null; IsOnlineMeeting?: boolean; OnlineMeeting?: { JoinUrl?: string } | null; Categories?: string[]; Sensitivity?: string; ReminderMinutesBeforeStart?: number; IsReminderOn?: boolean; BodyPreview?: string; ResponseRequested?: boolean;
}
const SHOW: Record<string, ShowAs> = { Free: "free", Tentative: "tentative", Busy: "busy", Oof: "oof", WorkingElsewhere: "workingElsewhere" };
/** Times come in UTC without saying so; a whole day is a date, not a moment. */
const moment = (s: Stamp, allDay?: boolean) => (allDay ? new Date(`${s.DateTime.slice(0, 10)}T00:00:00`) : new Date(`${s.DateTime.slice(0, 19)}Z`)).getTime();
/** A call link written into an event, for the services people paste from. */
export const meetingLink = (text: string) => text.match(/https:\/\/(?:teams\.microsoft\.com|teams\.live\.com|meet\.google\.com|(?:[\w-]+\.)?zoom\.us)\/[^\s<>"]+/)?.[0];
export const meeting = (e: RemoteEvent): Meeting => ({
  id: e.Id, title: e.Subject || "(no title)", start: moment(e.Start, e.IsAllDay), end: moment(e.End, e.IsAllDay), where: e.Location?.DisplayName ?? "",
  online: !!e.IsOnlineMeeting, join: e.OnlineMeeting?.JoinUrl || e.OnlineMeetingUrl || meetingLink(`${e.Location?.DisplayName ?? ""} ${e.BodyPreview ?? ""}`), organizer: e.IsOrganizer ? "You" : e.Organizer?.EmailAddress?.Name, mine: !!e.IsOrganizer, isAllDay: e.IsAllDay,
  rooms: (e.Attendees ?? []).filter((a) => a.Type === "Resource").map((a) => a.EmailAddress?.Address ?? "").filter(Boolean),
  attendees: (e.Attendees ?? []).filter((a) => a.Type !== "Optional").map((a) => a.EmailAddress?.Address ?? "").filter(Boolean),
  optional: (e.Attendees ?? []).filter((a) => a.Type === "Optional").map((a) => a.EmailAddress?.Address ?? "").filter(Boolean),
  showAs: SHOW[e.ShowAs ?? ""], reminder: e.IsReminderOn ? e.ReminderMinutesBeforeStart : -1, notes: e.BodyPreview || undefined,
  category: e.Categories?.[0] && shown(e.Categories[0]), responseRequested: e.ResponseRequested, private: e.Sensitivity === "Private",
});
const utc = (at: number) => ({ DateTime: new Date(at).toISOString().slice(0, 19), TimeZone: "UTC" });
const day = (at: number) => { const d = new Date(at); return { DateTime: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}T00:00:00`, TimeZone: "UTC" }; };
export const eventFields = (e: Meeting) => ({
  Subject: e.title, Start: e.isAllDay ? day(e.start) : utc(e.start), End: e.isAllDay ? day(e.end) : utc(e.end), IsAllDay: !!e.isAllDay,
  Location: { DisplayName: e.where }, ShowAs: Object.keys(SHOW).find((k) => SHOW[k] === e.showAs) ?? "Busy",
  IsReminderOn: (e.reminder ?? -1) >= 0, ReminderMinutesBeforeStart: Math.max(0, e.reminder ?? 0),
  Attendees: [...(e.attendees ?? []).map((a) => ({ EmailAddress: { Address: a }, Type: e.rooms?.includes(a) ? "Resource" : "Required" })), ...(e.optional ?? []).map((a) => ({ EmailAddress: { Address: a }, Type: "Optional" }))],
  // No provider is named: naming one gets a meeting with no link.
  ...(e.online ? { IsOnlineMeeting: true } : {}),
  Categories: e.category ? [wire(e.category)] : [], Sensitivity: e.private ? "Private" : "Normal",
  ResponseRequested: e.responseRequested !== false, ...(e.notes === undefined ? {} : { Body: { ContentType: "Text", Content: e.notes } }),
});
export async function calendar(now = Date.now()): Promise<Meeting[]> {
  const iso = (days: number) => new Date(now + days * 864e5).toISOString();
  const out: RemoteEvent[] = [];
  while (out.length < 2000) {
    const { value } = await get<{ value: RemoteEvent[] }>(`/calendarview?startDateTime=${iso(-60)}&endDateTime=${iso(400)}&$top=100&$skip=${out.length}&$orderby=Start/DateTime`);
    const fresh = value.filter((e) => !out.some((x) => x.Id === e.Id));
    if (!fresh.length) break;
    out.push(...fresh);
  }
  return out.map(meeting);
}
export async function createEvent(e: Meeting): Promise<{ id: string; join?: string }> {
  const made = await write<RemoteEvent>("POST", "/events", eventFields(e));
  return { id: made.Id, join: made.OnlineMeeting?.JoinUrl };
}
/** Only what was changed is sent, so that what this app does not show in full survives an edit. */
export function changedFields(before: Meeting, after: Meeting): Record<string, unknown> {
  const was = eventFields({ ...before, rooms: after.rooms }) as Record<string, unknown>;
  const now = eventFields(after) as Record<string, unknown>;
  // A cleared description has to be said, or the old one stays.
  if ((before.notes ?? "") !== (after.notes ?? "")) now.Body = { ContentType: "Text", Content: after.notes ?? "" };
  // A Teams meeting keeps its way in inside the description, which plain text written over it would lose.
  if (before.online) delete now.Body;
  return Object.fromEntries(Object.entries(now).filter(([key, value]) => JSON.stringify(was[key]) !== JSON.stringify(value)));
}
export async function updateEvent(before: Meeting, after: Meeting): Promise<{ id: string; join?: string }> {
  const fields = changedFields(before, after);
  if (!Object.keys(fields).length) return { id: after.id, join: after.join };
  const made = await write<RemoteEvent>("PATCH", `/events/${at(after.id)}`, fields);
  return { id: after.id, join: made.OnlineMeeting?.JoinUrl };
}
export async function deleteEvent(id: string) { await write("DELETE", `/events/${at(id)}`); }
/* The sealed cache. */
export interface Cache { address: string; mails: Kept[]; events: Meeting[]; folders: OwnFolder[]; drafts?: (Draft & { blobs?: [string, string][] })[]; pending?: Pending[] }
/** Null when nothing has been kept yet. Throws when something was kept and can't be opened: it must not be overwritten. */
export async function cached(): Promise<(Omit<Cache, "mails"> & { mails: Mail[] }) | null> {
  const text = await invoke<string | null>("cache_load");
  if (!text) return null;
  const c = JSON.parse(text) as Cache;
  for (const f of c.folders ?? []) { folderOf.set(f.id.slice(2), f.id); folderId.set(f.id, f.id.slice(2)); }
  return { ...c, mails: c.mails.map(ids.restore), drafts: (c.drafts ?? []).map(({ blobs, ...d }) => { const kept = ids.unpack(d); if (blobs?.length) held.set(kept.id, new Map(blobs)); return kept; }) };
}
export const cache = (address: string, mails: Mail[], events: Meeting[], folders: OwnFolder[], drafts: Draft[] = [], pending: Pending[] = []) =>
  invoke("cache_save", { data: JSON.stringify({ address, mails: mails.filter((m) => m.folder !== "drafts").flatMap(ids.keep), events, folders, drafts: drafts.map((d) => ({ ...ids.pack(d), blobs: filesOf(d.id) })), pending } satisfies Cache) });

export async function disconnect() {
  await invoke("cache_clear").catch(() => {});
  await invoke("outlook_disconnect");
  localStorage.removeItem("account");
  localStorage.removeItem("tree-outlook");
  location.reload();
}
export function useOutlook() {
  localStorage.setItem("account", "outlook");
  location.reload();
}

export interface Invitation { html?: string; text: string; guests: { address: string; optional: boolean; said: string }[] }
export async function invitation(id: string): Promise<Invitation> {
  const e = await get<{ Body?: { ContentType?: string; Content?: string }; Attendees?: (Who & { Type?: string; Status?: { Response?: string } })[] }>(`/events/${at(id)}?$select=Body,Attendees`);
  const content = e.Body?.Content ?? "", html = e.Body?.ContentType?.toLowerCase() === "html" && textOf(content).trim() ? content : undefined;
  return { html, text: html ? "" : textOf(content).trim(), guests: (e.Attendees ?? []).map((a) => ({ address: a.EmailAddress?.Address ?? "", optional: a.Type === "Optional", said: a.Status?.Response ?? "" })) };
}
export type Response = "accept" | "tentativelyaccept" | "decline";
export const respond = async (id: string, how: Response) => { await write("POST", `/events/${at(id)}/${how}`, { SendResponse: true, Comment: "" }); };

/* Rules that Outlook runs itself, on mail as it arrives. */
const words = (s?: string) => (s ?? "").split(",").map((w) => w.trim()).filter(Boolean);
const level = (i?: string) => (i === "high" ? "High" : i === "low" ? "Low" : undefined);
function predicates(p: Predicates) {
  const out: Record<string, unknown> = {};
  for (const [key, name] of [["senderContains", "SenderContains"], ["recipientContains", "RecipientContains"], ["subjectContains", "SubjectContains"], ["bodyContains", "BodyContains"]] as const) if (words(p[key]).length) out[name] = words(p[key]);
  for (const [key, name] of [["sentToMe", "SentToMe"], ["sentOnlyToMe", "SentOnlyToMe"], ["sentCcMe", "SentCcMe"], ["hasAttachments", "HasAttachments"]] as const) if (p[key]) out[name] = true;
  if (level(p.importance)) out.Importance = level(p.importance);
  if (words(p.senderIs).length) out.FromAddresses = words(p.senderIs).map((Address) => ({ EmailAddress: { Address } }));
  return out;
}
/** Null when Outlook can't be given the rule as it stands: nothing to match, nothing to do, or a folder only this Mac has. */
export function ruleFields(r: Rule, order: number, folder: (id: string) => string | undefined = destination) {
  const conditions = predicates(r.when), exceptions = predicates(r.except), actions: Record<string, unknown> = {};
  if (r.then.delete) actions.Delete = true;
  else if (r.then.moveToFolder) { const there = folder(r.then.moveToFolder); if (!there) return null; actions.MoveToFolder = there; }
  if (r.then.markAsRead) actions.MarkAsRead = true;
  if (level(r.then.markImportance)) actions.MarkImportance = level(r.then.markImportance);
  if (r.then.assignCategory) actions.AssignCategories = [`${r.then.assignCategory} category`];
  if (!Object.keys(conditions).length || !Object.keys(actions).length) return null;
  if (r.stop) actions.StopProcessingRules = true;
  return { DisplayName: r.name, Sequence: order, IsEnabled: r.on, Conditions: conditions, Actions: actions, ...(Object.keys(exceptions).length ? { Exceptions: exceptions } : {}) };
}
const RULES = "/MailFolders/inbox/messagerules";
/** Whether Outlook has a copy of this rule. */
export const onOutlook = (id: string) => id in (JSON.parse(localStorage.getItem("rules-on-server") ?? "{}") as object);
/** Brings Outlook's copy of the rules made here up to date. Returns the names of those it could not be given. */
/** `earlier` is what was already set up when the app opened: none of that is sent until it is changed. */
export async function mirrorRules(rules: Rule[], earlier: Set<string> = new Set()): Promise<string[]> {
  const known = JSON.parse(localStorage.getItem("rules-on-server") ?? "{}") as Record<string, { remote: string; what: string }>;
  const save = () => localStorage.setItem("rules-on-server", JSON.stringify(known));
  const refused: string[] = [];
  const drop = async (id: string) => {
    // One already removed in Outlook is as good as removed.
    await write("DELETE", `${RULES}/${at(known[id].remote)}`).catch((error) => { if (!/404|NotFound/i.test(String(error))) throw error; });
    delete known[id]; save();
  };
  for (const id of Object.keys(known)) if (!rules.some((r) => r.id === id)) await drop(id);
  for (const [i, rule] of rules.entries()) {
    const fields = ruleFields(rule, i + 1), what = JSON.stringify(fields);
    if (known[rule.id]?.what === what || (!known[rule.id] && earlier.has(JSON.stringify(rule)))) continue;
    if (known[rule.id]) await drop(rule.id);
    if (!fields) { refused.push(rule.name); continue; }
    known[rule.id] = { remote: (await write("POST", RULES, fields)).Id, what }; save();
  }
  return refused;
}
