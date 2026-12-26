import { getCurrentWindow } from "@tauri-apps/api/window";
import { Select } from "./controls";
import { Clock01Icon, Folder01Icon, Alert02Icon, ArchiveArrowDownIcon, ArrowDown01Icon, ArrowExpand01Icon, ArrowRight01Icon, ArrowShrink01Icon, Attachment01Icon, Calendar03Icon, Delete02Icon, Flag02Icon, Mail01Icon, MailReplyAll01Icon, PaintBoardIcon, PencilEdit02Icon, PinIcon, Settings02Icon, SidebarLeft01Icon, ArrowTurnForwardIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { isTauri } from "@tauri-apps/api/core";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import CommandPalette, { type CommandItem } from "@/components/arc/command-palette/command-palette";
import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import { Avatar } from "./Avatar";
import { openLink } from "./Body";
import { confirm } from "./confirm";
import { Calendar, MiniMonth, startOfDay } from "./Calendar";
import { Compose, tidy } from "./Compose";
import * as server from "./account";
import { codeIn, linkIn, mayHold, sameSite } from "./codes";
import { hold, overlay, transient, type Pending } from "./outbox";
import { feed, meant, still, type Swipe } from "./swipe";
import { sift, type Follow } from "./follow";
import { Invite as InviteView } from "./Invite";
import { Menu, MenuButton, type Item } from "./Menu";
import { openUrl } from "@tauri-apps/plugin-opener";
import { LIVE } from "./account";
import { content as readContent, contents, load, readFrom, remove, save } from "./db";
import { blank, fromMail, reply, signed, toMail, type Draft } from "./draft";
import { CATEGORIES, editEvent, EventEditor, newEvent, toMeeting, type EventDraft } from "./EventEditor";
import { events, time, type Owner } from "./Events";
import { conversations, isOther, participants, type Choices } from "./focus";
import { nameOf, PLAIN, START, VIRTUAL, type Tree, withView } from "./folders";
import { ME, setMe, type Content, type Invite, type Mail } from "./mail";
import { Message } from "./Message";
import { MyDay, type Task } from "./MyDay";
import { arrivals, dueMeetings, upNext } from "./alerts";
import { notify, onNoticeClick, type About } from "./notify";
import { FromFilter, peopleIn } from "./people";
import { clash, store, without, type Meeting } from "./repeat";
import { matches, newRule, run, type Rule } from "./rules";
import { external, warnings } from "./safe";
import type { Ask } from "./search.worker";
import { DEFAULTS, filled, type Settings as All } from "./settings";
import { Settings, type SectionName } from "./Settings";
import { Sidebar } from "./Sidebar";
import { findLook, paint, type Mode } from "./theme/theme";
import type { Theming } from "./Themes";

const HOUR = 3_600_000, DAY = 24 * HOUR;

/** State that survives a restart. A stored value that will not parse falls back to the start value. */
function useSaved<T>(key: string, start: T) {
  const [value, set] = useState<T>(() => { try { return JSON.parse(localStorage.getItem(key)!) ?? start; } catch { return start; } });
  useEffect(() => localStorage.setItem(key, JSON.stringify(value)), [key, value]);
  return [value, set] as const;
}
const dayOf = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });
const when = (at: number) => (new Date(at).toDateString() === new Date().toDateString() ? time(at) : dayOf.format(at));
const snoozedNow = (m: Mail, now: number) => !!m.snoozed && m.snoozed > now;
/** Set aside to answer: it leaves the Inbox, and stays where it is anywhere else. */
const parked = (m: Mail) => !!m.later && m.folder === "inbox";
/** Which lists a mail shows in. */
function inView(m: Mail, view: string, now: number) {
  if (view === "snoozed") return snoozedNow(m, now);
  if (view === "flagged") return m.flagged && m.folder !== "deleted" && m.folder !== "junk";
  if (view === "later") return !!m.later && m.folder !== "deleted" && m.folder !== "junk";
  return m.folder === view && !snoozedNow(m, now) && !parked(m);
}
const tomorrow = (now: number) => new Date(now + DAY).setHours(8, 0, 0, 0);
const categoryColor = (c: string) => `var(--tone-${{ Blue: "sky", Green: "green", Orange: "amber", Purple: "violet", Red: "rose", Yellow: "amber" }[c] ?? "teal"})`;
const THEMING: Theming = { look: "slate", mode: "system", own: [] };
// Slate replaced the first default look. Anyone still on that one is moved once, before it is read; picking it again sticks.
if (!localStorage.getItem("moved-to-slate")) {
  try {
    const kept = JSON.parse(localStorage.getItem("theming")!) as Theming | null;
    if (kept?.look === "iris") localStorage.setItem("theming", JSON.stringify({ ...kept, look: "slate" }));
  } catch { /* an unreadable value falls back to the default anyway */ }
  localStorage.setItem("moved-to-slate", "1");
}

/** New mail at a click; the arrow beside it offers the other things that can be made. */
function NewButton({ mail, event }: { mail: () => void; event: () => void }) {
  const [open, setOpen] = useState(false);
  const item = (label: string, key: string, run: () => void) => <button role="menuitem" autoFocus={key !== ""} onMouseDown={(e) => e.preventDefault()} onClick={() => { setOpen(false); run(); }}>{label}{key && <kbd>{key}</kbd>}</button>;
  return (
    <div className="new-split" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}
      onKeyDown={(e) => { if (open && e.key === "Escape") { e.stopPropagation(); setOpen(false); } }}>
      <button className="compose-button" title="New mail (C)" aria-label="New mail" onClick={mail}><HugeiconsIcon icon={PencilEdit02Icon} size={16} /></button>
      {/* WebKit does not focus a clicked button by itself, and the menu closes when focus leaves it. */}
      <button className="compose-button more-new" title="New mail or event" aria-label="New mail or event" aria-haspopup="menu" aria-expanded={open} onClick={(e) => { e.currentTarget.focus(); setOpen((v) => !v); }}>▾</button>
      {open && <div className="new-menu" role="menu">{item("New mail", "C", mail)}{item("New event", "", event)}</div>}
    </div>
  );
}

/** `now` with the fields that differ between `made` and `was` taken back to what they were. */
function undone(now: Mail, made: Mail, was: Mail): Mail {
  const out: Record<string, unknown> = { ...now };
  for (const key of new Set([...Object.keys(made), ...Object.keys(was)])) {
    const k = key as keyof Mail;
    if (JSON.stringify(made[k]) !== JSON.stringify(was[k])) out[key] = was[k];
  }
  return out as unknown as Mail;
}
export default function App() {
  const [mails, setMails] = useState<Mail[] | null>(null);
  const [view, setView] = useState("inbox");
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<number[] | null>(null);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [filesOnly, setFilesOnly] = useState(false);
  const [sender, setSender] = useState("");
  const [since, setSince] = useState(0);
  const [open, setOpen] = useState<number | null>(null);
  const [picked, setPicked] = useState<number[]>([]);
  const [side, setSide] = useState(true);
  const [settingsAt, setSettingsAt] = useState<SectionName | null>(null);
  const [ruleDraft, setRuleDraft] = useState<Rule | null>(null);
  const [sweeping, setSweeping] = useState<Mail | null>(null);
  const [sweepHow, setSweepHow] = useState("delete");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [zoom, setZoom] = useState(false);
  const [editing, setEditing] = useState<EventDraft | null>(null);
  // Events made here live in settings storage until there is an account: move them into the encrypted store then.
  const [own, setOwn] = useSaved<Meeting[]>("events", []);
  const [saved, setSettings] = useSaved<All>("settings", DEFAULTS);
  const settings = useMemo(() => filled(saved), [saved]);
  const [tab, setTab] = useState<"focused" | "other">("focused");
  const [unfolded, setUnfolded] = useState<number[]>([]);
  const [expanded, setExpanded] = useState<number[]>([]);
  const [wide, setWide] = useState(false);
  const [palette, setPalette] = useState(false);
  const [day, setDay] = useState(() => startOfDay(Date.now()));
  const [myDay, setMyDay] = useSaved("my-day", window.innerWidth > 1360);
  const [tasks, setTasks] = useSaved<Task[]>("tasks", []);
  const [choices, setChoices] = useSaved<Choices>("focus", {});
  const [toast, setToast] = useState<{ text: string; undo?: () => void; stays?: boolean; join?: string } | null>(null);
  const [tree, setTree] = useSaved<Tree>(LIVE ? "tree-outlook" : "tree", LIVE ? PLAIN : START);
  const [trusted, setTrusted] = useSaved<string[]>("trusted-senders", []);
  const [reportTo, setReportTo] = useSaved("report-to", "");
  const [theming, setTheming] = useSaved<Theming>("theming", THEMING);
  const [system, setSystem] = useState(() => matchMedia("(prefers-color-scheme: dark)").matches);
  const [now, setNow] = useState(Date.now);
  const [scroll, setScroll] = useState(0);
  const [status, setStatus] = useState(LIVE ? "Connecting…" : "Sample mail, not connected");
  const [address, setAddress] = useState("");
  const [synced, setSynced] = useState(false);
  const [readable, setReadable] = useState(false);
  // Mails asked to show in their own colours rather than the theme's.
  const [original, setOriginal] = useState<number[]>([]);
  const [theirs, setTheirs] = useState<Meeting[]>([]);
  const [folders, setFolders] = useState<server.OwnFolder[]>([]);
  const [remoteHits, setRemoteHits] = useState<number[]>([]);
  const [notifyFrom, setNotifyFrom] = useSaved<string[]>("notify-from", []);
  const [follows, setFollows] = useSaved<Follow[]>("follow-ups", []);
  const chosenPeople = useRef(notifyFrom);
  chosenPeople.current = notifyFrom;
  const mailNotices = useRef(settings.mail.notices);
  mailNotices.current = settings.mail.notices;
  /** Changes waiting for a connection, by the server's names. */
  const pending = useRef<Pending[]>([]);
  const [waitingFor, setWaiting] = useState(0);
  const flushing = useRef(false), online = useRef(false), holdSends = useRef(0), told_ = useRef(false);
  const [hidden, setHidden] = useState<string[]>([]);
  const drafts = useRef(new Map<number, Draft>()), sending = useRef(new Set<number>()), applyLater = useRef<(before: Mail[], after: Mail[], text: string, done?: () => void) => void>(() => {});
  const [height, setHeight] = useState(700);
  const list = useRef<HTMLDivElement>(null), box = useRef<HTMLInputElement>(null);
  const undos = useRef<(() => void)[]>([]);
  const dragging = useRef<number | null>(null);
  const anchor = useRef(0);
  const worker = useRef<Worker | null>(null), seq = useRef(0);
  const all = useRef<Mail[]>([]);
  all.current = mails ?? [];
  const ROW = settings.mail.density === "cozy" ? 76 : 40;

  const shown: Mode = theming.mode === "system" ? (system ? "dark" : "light") : theming.mode;
  useLayoutEffect(() => paint(findLook(theming.look, theming.own), shown), [theming, shown]);
  useEffect(() => {
    const q = matchMedia("(prefers-color-scheme: dark)"), on = () => setSystem(q.matches);
    q.addEventListener("change", on);
    const tick = setInterval(() => setNow(Date.now()), 15_000);
    return () => { q.removeEventListener("change", on); clearInterval(tick); };
  }, []);

  const ask = useCallback((message: Ask) => worker.current?.postMessage(message), []);
  /** Mail arriving from the server: it changes the screen and the index, and is never sent back. */
  const absorb = useCallback((got: Mail[], checked = false) => {
    // A draft with changes made here shows those, not the server's older copy, and keeps its send time.
    const shown = got.map((m) => { const d = drafts.current.get(m.id); return d ? toMail(d, "drafts", m.at)[0] : m; });
    // What is waiting to be told to the server is not overwritten by what the server still has.
    const laid = overlay(shown, pending.current, server.ids.remote);
    // One that waits and is not among these stays as it is, rather than being taken for gone.
    const here = new Set(laid.map((m) => m.id));
    const busy = pending.current.length ? new Set([...server.busy, ...pending.current.map((p) => server.ids.of(p.rid)).filter((id) => !here.has(id))]) : server.busy;
    setMails((old) => server.merge(old ?? [], laid, checked, busy));
    worker.current?.postMessage({ add: got.map((m) => ({ ...m, text: m.preview })) });
  }, []);
  /** The account's own folders, keeping wherever they have been put on this Mac. */
  const arrange = useCallback((own: server.OwnFolder[]) => {
    setFolders(own);
    setTree((t) => {
      const there = new Set(own.map((f) => f.id)), placed = new Set(t.sections.flatMap((x) => x.folders));
      const sections = t.sections.map((x) => ({ ...x, folders: x.folders.filter((f) => !f.startsWith("o:") || there.has(f)) }));
      const fresh = own.map((f) => f.id).filter((id) => !placed.has(id));
      const custom = [...t.custom.filter((f) => !f.id.startsWith("o:")), ...own];
      if (!fresh.length) return { custom, sections };
      return { custom, sections: sections.some((x) => x.id === "own") ? sections.map((x) => (x.id === "own" ? { ...x, folders: [...x.folders, ...fresh] } : x)) : [...sections, { id: "own", name: "Folders", folders: fresh }] };
    });
  }, []);
  useEffect(() => {
    let live = true;
    const w = new Worker(new URL("./search.worker.ts", import.meta.url), { type: "module" });
    w.onmessage = ({ data }) => { if (data.seq === seq.current) setHits(data.ids); };
    worker.current = w;
    let poll: ReturnType<typeof setInterval> | undefined, retry: ReturnType<typeof setTimeout> | undefined, stop = () => {};
    if (!LIVE) void load().then((found) => { if (live) { setMails(found); w.postMessage({ build: true }); } });
    else {
      readFrom(server.body);
      setMe("");
      const events = () => server.calendar().then((found) => live && setTheirs((was) => (JSON.stringify(was) === JSON.stringify(found) ? was : found)), () => live && setStatus("Could not fetch the calendar"));
      let fetched = 0, calendar = 0;
      let mine = "", since = 0;
      const told = new Set<string>();
      /** The code and the link in a mail, if the whole of it can be read quickly. */
      const offer = async (m: Mail): Promise<{ code?: string; link?: string }> => {
        const whole = await Promise.race([server.body(m.id).catch(() => undefined), new Promise<undefined>((ok) => setTimeout(ok, 6000))]);
        const code = codeIn(m.subject, whole?.text ?? m.preview);
        // From a notice a link is opened unseen, so only one that goes to the sender's own site is offered there.
        const found = whole?.html && !warnings(m).length ? linkIn(m.subject, whole.html) : undefined;
        return { code, link: found && sameSite(found.host, m.email) ? found.url : undefined };
      };
      const announce = (got: Mail[]) => {
        const fresh = arrivals(got, { since, told, mode: mailNotices.current, chosen: chosenPeople.current, me: mine });
        const about = (m: Mail) => ({ kind: "mail" as const, key: server.ids.remote(m.id) ?? String(m.id) });
        const tell = (m: Mail) => void notify(m.from, m.preview, about(m), m.subject).catch(() => {});
        // One that may hold a code or a sign-in link gets its own notice with a button, however many arrived with it.
        const special = fresh.filter((m) => mayHold(m.subject, m.preview)).slice(0, 4);
        for (const m of special) void offer(m).then((found) => notify(m.from, found.code ? `Code ${found.code}` : m.preview, { ...about(m), ...found }, m.subject)).catch(() => {});
        const rest = fresh.filter((m) => !special.includes(m));
        if (rest.length > 3) return void notify(`${rest.length} new mails`, [...new Set(rest.map((m) => m.from))].join(", "), { kind: "inbox", key: String(rest[0].at) }).catch(() => {});
        rest.forEach(tell);
      };
      /** New mail now; the calendar, which changes less, every few minutes. */
      const check = () => {
        if (Date.now() - fetched < 10_000) return;
        fetched = Date.now();
        void server.newest().then((got) => {
          announce(got);
          online.current = true;
          absorb(got, true); setStatus("Up to date");
          void flush_.current();
        }, (e) => live && setStatus(e === "Sign in again" ? "Signed out. Reconnect in Settings › Account." : "Could not check for new mail"));
        if (Date.now() - calendar > 300_000) { calendar = Date.now(); void events(); }
      };
      /** Offline or signed out at launch is tried again, not given up on. */
      // The sign-in window is only brought up for someone looking at the app: never by a retry, or a start in the menu bar.
      let starting = false;
      const start = async (again = false) => {
        if (starting) return;
        starting = true;
        clearTimeout(retry);
        try {
          const quiet = again || (isTauri() && !(await getCurrentWindow().isVisible().catch(() => true)));
          await server.sync((a) => { mine = a; setMe(a); setAddress(a); }, (got) => { for (const m of got) if (m.folder === "inbox") since = Math.max(since, m.at); if (live) absorb(got); }, (own) => live && arrange(own),
            (folder, seen, all) => {
              const have = new Set(seen.map((m) => m.id)), oldest = Math.min(...seen.map((m) => m.at));
              const waits = new Set(pending.current.map((p) => server.ids.of(p.rid)));
              if (live && folder !== "drafts") setMails((old) => old && old.filter((m) => m.folder !== folder || have.has(m.id) || server.busy.has(m.id) || waits.has(m.id) || !(all || m.at > oldest)));
            }, (text) => live && setStatus(text), quiet);
          if (!live) return;
          setSynced(true);
          online.current = true;
          void flush_.current();
          calendar = fetched = Date.now();
          void events();
          server.prune();
          poll = setInterval(check, 30_000);
          addEventListener("focus", check);
          addEventListener("online", check);
        } catch (error) {
          if (!live) return;
          setStatus(`Not connected: ${String(error).slice(0, 100)}. Trying again shortly.`);
          retry = setTimeout(() => void start(true), 30_000);
        } finally {
          starting = false;
        }
      };
      // What was seen last time shows at once, and the server is asked at the same time.
      // The Keychain may stop to ask: nothing is saved until its answer is in.
      let fresh = false;
      void server.cached().then((kept) => {
        if (!live) return;
        if (kept) {
          if (!fresh) { setMe(kept.address); setAddress(kept.address); setTheirs(kept.events); arrange(kept.folders); }
          // Read before anything is laid over it: the server may have answered first.
          pending.current = [...(kept.pending ?? []), ...pending.current.filter((p) => !kept.pending?.some((k) => k.rid === p.rid))];
          setWaiting(pending.current.length);
          absorb(kept.mails.filter((m) => !all.current.some((x) => x.id === m.id)));
          if (pending.current.length) setMails((old) => old && overlay(old, pending.current, server.ids.remote));
          // What only this Mac knows, on a copy the server has already sent.
          const local = new Map(kept.mails.filter((m) => m.pinned || m.snoozed || m.later).map((m) => [m.id, m]));
          setMails((old) => old && old.map((m) => { const k = local.get(m.id); return k ? { ...m, pinned: k.pinned, snoozed: k.snoozed, later: k.later } : m; }));
          void flush_.current();
          // Drafts and scheduled sends are only on this Mac, however late they are read.
          for (const d of kept.drafts ?? []) { drafts.current.set(d.id, d); const [m, c] = toMail(d, "drafts"); server.remember(c); absorb([m]); }
          const unsure = (kept.drafts ?? []).filter((d) => d.sending);
          if (unsure.length) setToast({ text: `${unsure[0].subject || "A mail"} may or may not have gone. Check Sent before sending it again.`, stays: true });
        }
        setMails((old) => old ?? []);
        setReadable(true);
      }, (error) => {
        if (!live) return;
        setMails((old) => old ?? []);
        // One that can't be opened has been moved aside, so saving starts afresh. A Keychain refusal leaves all as it was.
        if (error === "unreadable") setReadable(true);
        setToast({ text: error === "unreadable" ? "What was kept on this Mac could not be opened. It was set aside." : "The Keychain did not allow reading what is kept here. Nothing will be saved.", stays: true });
      });
      const late = setTimeout(() => { fresh = true; }, 1500);
      void start();
      const back = () => { if (live && !online.current) void start(true); };
      addEventListener("online", back);
      stop = () => { removeEventListener("online", back); clearTimeout(late); clearTimeout(retry); removeEventListener("focus", check); removeEventListener("online", check); };
    }
    return () => { live = false; clearInterval(poll); stop(); w.terminate(); };
  }, []);
  // The index lives on another thread: typing never waits for it.
  useEffect(() => {
    if (!query.trim()) { seq.current++; setHits(null); return; }
    ask({ query, seq: ++seq.current });
  }, [query, mails === null, ask]);
  // Only the first lines are held here, so the server is asked to search the whole text as well.
  useEffect(() => {
    setRemoteHits([]);
    if (!LIVE || query.trim().length < 3) return;
    let live = true;
    const t = setTimeout(() => void server.find(query).then((found) => { if (live) { absorb(found); setRemoteHits(found.map((m) => m.id)); } }, () => {}), 500);
    return () => { live = false; clearTimeout(t); };
  }, [query]);

  // The list is taken away while a mail is expanded, or the calendar or settings are open: watch the new one, where it was left.
  const listGone = view === "calendar" || !!settingsAt || (wide && open !== null);
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    el.scrollTop = scroll;
    setHeight(el.clientHeight);
    const watch = new ResizeObserver(() => setHeight(el.clientHeight));
    watch.observe(el);
    return () => watch.disconnect();
  }, [mails === null, listGone]);
  // Two fingers across a row. Listened for directly, so that the sideways scroll can be taken from the page.
  const swipeAt = useRef<{ state: Swipe; row?: HTMLElement; timer?: ReturnType<typeof setTimeout> }>({ state: still() });
  const swiped = useRef<(id: number, to: "archive" | "deleted") => void>(() => {});
  useEffect(() => {
    const el = list.current;
    if (!el) return;
    const held = swipeAt.current;
    const rest = () => { held.row?.removeAttribute("data-swipe"); held.row?.style.removeProperty("--swipe"); held.row = undefined; };
    const onWheel = (e: WheelEvent) => {
      const fresh = performance.now() - held.state.last > 180;
      held.state = feed(held.state, e.deltaX, e.deltaY, performance.now());
      if (held.state.axis !== "x") return;
      e.preventDefault();
      if (fresh || !held.row) { rest(); held.row = (e.target as Element).closest<HTMLElement>(".slot-row") ?? undefined; }
      const row = held.row;
      if (!row) return;
      row.style.setProperty("--swipe", `${held.state.offset}px`);
      const to = meant(held.state);
      row.dataset.swipe = to ?? (held.state.offset > 0 ? "right" : "left");
      clearTimeout(held.timer);
      held.timer = setTimeout(() => { const id = Number(row.dataset.id); rest(); held.state = still(); if (to) swiped.current(id, to); }, 180);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => { el.removeEventListener("wheel", onWheel); clearTimeout(held.timer); rest(); };
  }, [mails === null, listGone, !!settingsAt]);
  const top = () => { setScroll(0); setPicked([]); if (list.current) list.current.scrollTop = 0; };

  const byId = useMemo(() => new Map((mails ?? []).map((m) => [m.id, m])), [mails]);
  const filtering = unreadOnly || filesOnly || !!sender || !!since;
  const rows = useMemo(() => {
    let found = query.trim() && hits ? [...new Set([...hits, ...remoteHits])].flatMap((id) => byId.get(id) ?? []) : (mails ?? []).filter((m) => inView(m, view, now) || (m.id === open && m.folder === view && !parked(m) && !snoozedNow(m, now)));
    // The open mail stays while it is being read, even once it no longer counts as unread.
    if (unreadOnly) found = found.filter((m) => m.unread || m.id === open);
    if (filesOnly) found = found.filter((m) => m.files.length);
    if (sender) found = found.filter((m) => m.email === sender);
    if (since) found = found.filter((m) => m.at >= since);
    return found;
  }, [mails, byId, hits, remoteHits, query, view, unreadOnly, filesOnly, sender, since, open, now]);
  const current = open === null ? undefined : byId.get(open);
  // Everyone in a conversation, wherever each mail is filed: your own replies sit in Sent.
  const byThread = useMemo(() => {
    const out = new Map<number, Mail[]>();
    for (const m of mails ?? []) if (m.folder !== "drafts" && m.folder !== "deleted") { const t = out.get(m.thread); if (t) t.push(m); else out.set(m.thread, [m]); }
    return out;
  }, [mails]);
  // The list shows conversations; a search shows every match on its own line.
  const tabbed = settings.mail.focused && view === "inbox" && !query.trim() && !sender;
  const single = !!query.trim() || !settings.mail.conversations;
  const items = useMemo(() => {
    const mine = tabbed ? rows.filter((m) => isOther(m, choices) === (tab === "other")) : rows;
    if (single) return mine.map((m) => ({ mail: m, size: 1, child: false, group: [m] }));
    return conversations(mine).flatMap((group) => {
      // The count and the unfolded lines cover the whole thread; actions on the row still touch only this folder.
      const whole = byThread.get(group[0].thread) ?? group, rest = whole.length > group.length ? whole : group;
      const head = { mail: group[0], size: rest.length, child: false, group };
      return unfolded.includes(group[0].thread) ? [head, ...[...rest].sort((a, b) => b.at - a.at).filter((m) => m.id !== group[0].id).map((m) => ({ mail: m, size: 1, child: true, group: [m] }))] : [head];
    });
  }, [rows, tabbed, choices, tab, single, unfolded, byThread]);
  const rowOf = (id: number | null) => { const own = items.findIndex((x) => x.mail.id === id); return own >= 0 ? own : items.findIndex((x) => x.group.some((m) => m.id === id)); };
  const at = rowOf(open);
  const otherUnread = useMemo(() => (tabbed ? rows.filter((m) => m.unread && isOther(m, choices)).length : 0), [rows, tabbed, choices]);
  const focusedUnread = useMemo(() => (tabbed ? rows.filter((m) => m.unread && !isOther(m, choices)).length : 0), [rows, tabbed, choices]);
  const thread = useMemo(() => (current ? (mails ?? []).filter((m) => m.thread === current.thread && m.id !== current.id && m.folder !== "drafts").sort((a, b) => a.at - b.at).slice(-20) : []), [mails, current]);
  const counts = useMemo(() => {
    const out: Record<string, number> = {};
    for (const m of mails ?? []) {
      if (m.folder === "drafts") out.drafts = (out.drafts ?? 0) + 1;
      else if (snoozedNow(m, now)) out.snoozed = (out.snoozed ?? 0) + 1;
      else if (m.later && m.folder !== "deleted" && m.folder !== "junk") out.later = (out.later ?? 0) + 1;
      if (m.folder !== "drafts" && !snoozedNow(m, now) && m.unread && !parked(m)) out[m.folder] = (out[m.folder] ?? 0) + 1;
    }
    return out;
  }, [mails, now]);
  // A connected account shows its own calendar, never the sample one.
  const agenda = useMemo(() => (LIVE ? theirs : events(mails ?? [], now, own)), [mails, now, own, theirs]);
  useEffect(() => {
    if (!mails || !readable) return;
    const t = setTimeout(() => void saveNow().catch(() => setStatus("Up to date. Nothing is kept on disk: the Keychain refused.")), 4000);
    return () => clearTimeout(t);
  }, [synced, readable, mails, theirs, folders, address]);
  const people = useMemo(() => peopleIn(mails ?? [], ME), [mails]);
  const soon = upNext(agenda, now, hidden);
  useEffect(() => { setTree((t) => withView(t, "later")); }, [tree.sections.length]);
  /** Everyone who has sent something, machines too: a filter should be able to find any of them. */
  const senders = useCallback(() => {
    const found = new Map<string, string>();
    for (const m of all.current) if (m.email !== ME && m.folder !== "drafts" && !found.has(m.email)) found.set(m.email, m.from);
    return [...found].map(([email, name]) => ({ name, email })).sort((a, b) => a.name.localeCompare(b.name));
  }, [mails]);

  const now_ = useRef({ address: "", theirs: [] as Meeting[], folders: [] as server.OwnFolder[], readable: false });
  now_.current = { address, theirs, folders, readable };
  /** Writes what is held now, without waiting. Sending relies on this being done before the request leaves. */
  const saveNow = async () => {
    const n = now_.current;
    if (LIVE && n.readable) await server.cache(n.address, all.current, n.theirs, n.folders, [...drafts.current.values()], pending.current);
  };
  /** Keeps what could not be told to Outlook, on disk as well. */
  const later_ = (list: Pending[]) => {
    pending.current = list;
    setWaiting(list.length);
    void saveNow().catch(() => {});
  };
  /** Tells Outlook what has been waiting, one mail at a time, and stops where it can't be reached. */
  const flush = async () => {
    if (flushing.current || !online.current || !pending.current.length) return;
    flushing.current = true;
    try {
      while (pending.current.length) {
        const p = pending.current[0], id = server.ids.of(p.rid);
        const blank_ = { id, at: p.at, thread: 0, from: "", email: "", to: [], cc: [], subject: "", preview: "", important: false, files: [] };
        try {
          if (p.drop) await server.destroy(id, false);
          else await server.push({ ...blank_, ...p.from }, { ...blank_, ...p.to });
        } catch (error) {
          if (transient(error) || error === "401") break;
          setToast({ text: `One change made offline could not be made: ${String(error).slice(0, 80)}`, stays: true });
        }
        // More may have been done to this mail while it was on its way.
        const now_p = pending.current.find((x) => x.rid === p.rid);
        const rest = pending.current.filter((x) => x.rid !== p.rid);
        later_(now_p && now_p !== p ? [...rest, { ...now_p, rid: server.ids.remote(id) ?? p.rid, from: p.to }] : rest);
      }
    } finally { flushing.current = false; }
  };
  const flush_ = useRef(flush);
  flush_.current = flush;
  /** The one way mail changes: screen, then disk or server, then search index. */
  const put = useCallback((changed: Mail[], written: Content[] = []) => {
    const before = new Map(all.current.map((m) => [m.id, m]));
    const ids = new Map(changed.map((m) => [m.id, m]));
    setMails((old) => {
      // New mail can arrive before what was kept has been read.
      const was = old ?? [], next = was.map((m) => ids.get(m.id) ?? m);
      const known = new Set(was.map((m) => m.id)), fresh = changed.filter((m) => !known.has(m.id));
      return fresh.length ? [...fresh, ...next].sort((a, b) => b.at - a.at) : next;
    });
    if (written.length) ask({ add: changed.map((m) => ({ ...m, text: written.find((c) => c.id === m.id)!.text })) });
    if (!LIVE) return void save(changed, written).catch(() => setToast({ text: "Could not save to disk." }));
    written.forEach(server.remember);
    for (const after of changed) {
      const was = before.get(after.id);
      // Drafts are saved whole, by `keep`.
      if (!was || was.folder === "drafts" || after.folder === "drafts") continue;
      const rid = server.ids.remote(after.id);
      // Behind one that is already waiting, so that they arrive in the order they were made.
      if (rid && (!navigator.onLine || pending.current.some((p) => p.rid === rid))) { later_(hold(pending.current, rid, was, after)); continue; }
      void server.push(was, after).catch((error) => {
        if (rid && transient(error)) return later_(hold(pending.current, rid, was, after));
        setMails((old) => old!.map((m) => (m.id === was.id ? undone(m, after, was) : m)));
        setToast({ text: `Outlook did not accept that: ${String(error).slice(0, 80)}` });
      });
    }
  }, [ask]);
  /** Puts back what a change from `was` to `made` altered, and leaves alone whatever has changed since. */
  const revert = (was: Mail[], made: Mail[]) => {
    const to = new Map(made.map((m) => [m.id, m]));
    put(was.flatMap((w) => { const current_ = all.current.find((m) => m.id === w.id), after = to.get(w.id); return current_ && after ? [undone(current_, after, w)] : []; }));
  };
  const eraseNow = useRef<(id: number) => void>(() => {});
  const erase = useCallback((id: number, sure = false) => {
    const m = all.current.find((x) => x.id === id);
    if (!sure && (m?.folder === "deleted" || m?.folder === "drafts")) {
      const draft = m.folder === "drafts";
      return void confirm({ title: draft ? "Delete this draft?" : "Delete for good?", body: `“${m.subject || "(no subject)"}” cannot be brought back.`, action: "Delete", final: true }).then((yes) => { if (yes) eraseNow.current(id); });
    }
    if (LIVE && !navigator.onLine && m?.folder !== "drafts") return setToast({ text: "Removing for good has to wait until you are online." });
    undos.current = [];
    setMails((old) => old!.filter((x) => x.id !== id));
    ask({ drop: [id] });
    if (!LIVE) return void remove(id);
    drafts.current.delete(id);
    // A draft written here was never on the server.
    if (!server.ids.remote(id)) return;
    void server.destroy(id, m?.folder === "deleted" || m?.folder === "drafts").catch((error) => { if (m) { absorb([m]); setToast({ text: `Outlook did not delete that: ${String(error).slice(0, 80)}` }); } });
  }, [ask]);
  eraseNow.current = (id) => erase(id, true);
  const change = (id: number, patch: Partial<Mail>) => { const m = all.current.find((x) => x.id === id); if (m) put([{ ...m, ...patch }]); };

  /** Saves a change with a way back, from the toast or with Z. */
  const undoable = (text: string, back: () => void) => {
    const undo = () => { undos.current = undos.current.filter((u) => u !== undo); back(); setToast(null); };
    undos.current.push(undo);
    setToast({ text, undo });
  };
  const apply = (before: Mail[], after: Mail[], text: string, done?: () => void) => {
    if (!after.length) return setToast({ text: "Nothing to change." });
    if (LIVE && after.length > 25) {
      const [b, a] = [before[0], after[0]], n = `${after.length} mails`;
      const [verb, title] = after.every((m, i) => m.folder !== before[i].folder)
        ? a.folder === "deleted" ? ["Delete", `Delete ${n}?`] : a.folder === "archive" ? ["Archive", `Archive ${n}?`] : ["Move", `Move ${n} to ${nameOf(tree, a.folder)}?`]
        : after.some((m, i) => m.unread !== before[i].unread) ? ["Mark", `Mark ${n} as ${a.unread ? "unread" : "read"}?`]
        : after.some((m, i) => m.flagged !== before[i].flagged) ? a.flagged ? ["Flag", `Flag ${n}?`] : ["Unflag", `Remove the flag from ${n}?`]
        : String(a.categories) !== String(b.categories) || after.some((m, i) => String(m.categories) !== String(before[i].categories)) ? ["Change", `Change the categories of ${n}?`]
        : ["Change", `Change ${n}?`];
      const senders = [...new Set(before.map((m) => m.from))];
      const from = senders.length > 3 ? `${senders.slice(0, 3).join(", ")} and ${senders.length - 3} more` : senders.join(", ");
      return void confirm({ title, body: `From ${from}. This changes them in Outlook; ⌘Z undoes it.`, action: `${verb} ${after.length}` })
        .then((yes) => { if (yes) applyLater.current(before, after, text, done); });
    }
    commit(before, after, text);
    done?.();
  };
  const commit = (before: Mail[], after: Mail[], text: string) => {
    put(after);
    if (after.some((m) => m.id === open && m.folder !== byId.get(m.id)?.folder)) { const row = rowOf(open); setOpen((items[row + 1] ?? items[row - 1])?.mail.id ?? null); }
    undoable(text, () => { revert(before, after); setOpen(before[0].id); });
  };
  // What was answered yes to is laid over the mails as they are by then, not as they were when asked.
  applyLater.current = (before, after, text, done) => {
    const now = before.map((b) => all.current.find((x) => x.id === b.id) ?? b);
    commit(now, now.map((m, i) => ({ ...m, ...Object.fromEntries(Object.entries(after[i]).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(before[i][k as keyof Mail]))), ...("later" in after[i] && !after[i].later ? { later: undefined } : {}) })), text);
    done?.();
  };
  /** A row stands for its whole conversation; an unfolded line or a search hit only for itself. */
  const wholeOf = (mail: Mail) => {
    const together = items[rowOf(mail.id)]?.group.filter((m) => m.folder === mail.folder) ?? [];
    return together.some((m) => m.id === mail.id) ? together : [mail];
  };
  const act = (mail: Mail, patch: Partial<Mail>, text: string) => { const before = wholeOf(mail); apply(before, before.map((m) => ({ ...m, ...patch })), text); };
  const move = (mail: Mail, folder: string) => { if (mail.folder !== folder && mail.folder !== "drafts") act(mail, { folder, snoozed: undefined, later: undefined }, `Moved to ${nameOf(tree, folder)}`); };
  swiped.current = (id, to) => { const m = byId.get(id); if (m && m.folder !== "deleted") move(m, to); };
  const snooze = (mail: Mail, until: number) => act(mail, { snoozed: until }, `Snoozed until ${when(until)} ${time(until)}`);
  const replyLater = (mail: Mail) => act(mail, { later: !mail.later, snoozed: undefined }, mail.later ? "No longer waiting for a reply" : "Kept in Reply later");
  const report = (mail: Mail) => act(mail, { folder: "junk", reported: true }, LIVE ? "Moved to Junk. It was not forwarded to anyone." : reportTo ? `Moved to Junk. Would be reported to ${reportTo} once connected.` : "Moved to Junk. Set a report address to forward these.");
  const categorise = (mails: Mail[], category: string) => {
    const has = mails.every((m) => m.categories?.includes(category));
    apply(mails, mails.map((m) => ({ ...m, categories: category === "none" ? [] : has ? m.categories!.filter((c) => c !== category) : [...new Set([...(m.categories ?? []), category])] })), category === "none" ? "Categories removed" : has ? `${category} removed` : `Marked ${category}`);
  };

  // Several mails at once.
  const bulkable = (x: (typeof items)[number]) => !x.child || x.mail.folder === view;
  const chosenIds = new Set(picked);
  const chosen = picked.length ? [...new Map(items.filter((x) => chosenIds.has(x.mail.id)).flatMap((x) => x.group.filter((m) => m.folder === x.mail.folder && m.folder !== "drafts")).map((m) => [m.id, m])).values()] : [];
  const bulk = (patch: Partial<Mail>, text: string) => {
    // A search reaches every folder: what is already where it would go is left out, of the count and the undo alike.
    const some = patch.folder ? chosen.filter((m) => m.folder !== patch.folder) : chosen;
    apply(some, some.map((m) => ({ ...m, ...patch, ...(patch.folder ? { later: undefined, snoozed: undefined } : {}) })), `${text}: ${some.length} mail${some.length === 1 ? "" : "s"}`, () => setPicked([]));
  };
  const pickRow = (row: number, range: boolean) => {
    const id = items[row]?.mail.id;
    if (id === undefined) return;
    if (range) {
      const [a, b] = [anchor.current, row].sort((x, y) => x - y);
      setPicked([...new Set([...picked, ...items.slice(a, b + 1).filter(bulkable).map((x) => x.mail.id)])]);
    } else {
      anchor.current = row;
      setPicked(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]);
    }
  };

  const block = (mail: Mail) => {
    const before = all.current.filter((m) => m.email === mail.email && m.folder !== "junk");
    put(before.map((m) => ({ ...m, folder: "junk" })));
    setSettings({ ...settings, blocked: [...new Set([...settings.blocked, mail.email])] });
    setOpen(null);
    undoable(`Blocked ${mail.email}. ${before.length} moved to Junk.`, () => { revert(before, before.map((m) => ({ ...m, folder: "junk" }))); setSettings((s) => ({ ...s, blocked: filled(s).blocked.filter((x) => x !== mail.email) })); });
  };
  const ignore = (mail: Mail) => {
    const before = all.current.filter((m) => m.thread === mail.thread && m.folder !== "deleted" && m.folder !== "drafts");
    put(before.map((m) => ({ ...m, folder: "deleted" })));
    setSettings({ ...settings, ignored: [...new Set([...settings.ignored, mail.thread])] });
    setOpen(null);
    undoable("Conversation ignored and moved to Deleted.", () => { revert(before, before.map((m) => ({ ...m, folder: "deleted" }))); setSettings((s) => ({ ...s, ignored: filled(s).ignored.filter((x) => x !== mail.thread) })); });
  };
  /** Clears one sender's mail out of the folder being looked at. */
  const sweep = (mail: Mail, how: "delete" | "archive" | "latest" | "old", always: boolean) => {
    const mine = all.current.filter((m) => m.email === mail.email && m.folder === mail.folder).sort((a, b) => b.at - a.at);
    const before = how === "latest" ? mine.slice(1) : how === "old" ? mine.filter((m) => m.at < Date.now() - 10 * DAY) : mine;
    const folder = how === "archive" ? "archive" : "deleted";
    setSweeping(null);
    // A rule cannot keep the newest or wait ten days, so only "all of it" can be made to stick.
    const rule = always && (how === "delete" || how === "archive") ? newRule({ name: `Sweep ${mail.from}`, when: { senderIs: mail.email }, then: how === "archive" ? { moveToFolder: "archive" } : { delete: true } }) : null;
    if (!before.length && !rule) return setToast({ text: "Nothing to sweep." });
    if (rule) setSettings((s) => ({ ...s, rules: [...filled(s).rules, rule] }));
    put(before.map((m) => ({ ...m, folder })));
    if (before.some((m) => m.id === open)) setOpen(null);
    undoable(`Swept ${before.length} from ${mail.from}${rule ? ". A rule was added." : ""}`, () => { revert(before, before.map((m) => ({ ...m, folder }))); if (rule) setSettings((s) => ({ ...s, rules: filled(s).rules.filter((r) => r.id !== rule.id) })); });
  };

  const folderIds = useMemo(() => new Set(tree.sections.flatMap((s) => s.folders).filter((f) => !VIRTUAL.includes(f))), [tree]);
  const runRules = async (rules: Rule[]) => {
    const bodies = new Map<number, string>();
    // Bodies are only read when a rule looks inside them.
    const inbox = all.current.filter((m) => m.folder === "inbox");
    const inside = rules.some((r) => r.when.bodyContains || r.except.bodyContains);
    if (inside && LIVE) {
      setToast({ text: `Reading ${inbox.length} mails…`, stays: true });
      // All or nothing: judging a mail by its first lines could delete one the rule was meant to spare.
      try { for (const m of inbox) bodies.set(m.id, (await server.fetched(m.id)).text); }
      catch { return setToast({ text: "Not every mail could be read, so the rule was not run." }); }
      setToast(null);
    } else if (inside) {
      for (let after = -1, batch = await contents(after, 500); batch.length; batch = await contents(after, 500)) { for (const c of batch) bodies.set(c.id, c.text); after = batch[batch.length - 1].id; }
    }
    const out = run(rules, inbox, bodies, folderIds, ME);
    apply(out.before, out.after, `Rules changed ${out.after.length} mails${out.missing.length ? `. Folder missing for: ${out.missing.join(", ")}` : ""}`);
  };
  const matching = (rule: Rule) => (mails ?? []).filter((m) => m.folder === "inbox" && matches(rule, m, m.preview, ME)).length;
  const ruleFrom = (mail: Mail) => { setRuleDraft(newRule({ name: `From ${mail.from}`, when: { senderIs: mail.email } })); setSettingsAt("Rules"); setWide(false); };

  const whole = (id: number) => (LIVE ? server.fetched(id) : readContent(id));
  const openDraft = (id: number) => {
    const m = all.current.find((x) => x.id === id), mine = drafts.current.get(id);
    if (sending.current.has(id)) return setToast({ text: "That mail is on its way." });
    // Opening one that is waiting to go calls the sending off, or it would leave while being edited.
    if (mine?.sendAt) { const held_ = { ...mine, sendAt: undefined }; keep(held_); setToast({ text: "Sending was called off while you edit." }); return setDraft(held_); }
    if (mine) return setDraft(mine);
    if (LIVE) server.forget(id);
    if (m) void Promise.all([whole(id), LIVE ? server.draftExtras(id) : {}]).then(([c, extras]) => setDraft({ ...fromMail(m, c), ...extras }), () => setToast({ text: "Could not fetch that draft, so it was not opened." }));
  };
  const fold = (thread: number, open = !unfolded.includes(thread)) => setUnfolded(open ? [...new Set([...unfolded, thread])] : unfolded.filter((t) => t !== thread));
  const select = (row: number) => {
    const m = items[Math.max(0, Math.min(items.length - 1, row))]?.mail;
    if (!m) return;
    if (m.folder === "drafts") return openDraft(m.id);
    setDraft(null);
    setOpen(m.id);
    anchor.current = row;
    if (m.unread && settings.mail.markRead) change(m.id, { unread: false });
    const el = list.current, y = items.findIndex((x) => x.mail === m) * ROW;
    if (!el) return setScroll(Math.max(0, y - ROW * 2));
    if (y < el.scrollTop) el.scrollTop = y;
    else if (y + ROW > el.scrollTop + el.clientHeight) el.scrollTop = y + ROW - el.clientHeight;
  };
  const go = (to: string) => { if (LIVE) void server.refresh(to).then((got) => got.length && absorb(got), () => {}); setDraft(null); setView(to); setSettingsAt(null); setQuery(""); setSender(""); setSince(0); setOpen(null); setWide(false); top(); };
  const showSettings = (section: SectionName) => { setDraft(null); setRuleDraft(null); setSettingsAt(section); setWide(false); };

  const newId = () => Date.now();
  const signature = (id: string) => settings.signatures.find((s) => s.id === id)?.html ?? "";
  const compose = () => setDraft(signed(blank(newId()), signature(settings.signNew)));
  const keep = (d: Draft) => {
    if (LIVE) drafts.current.set(d.id, d);
    put(...(([m, c]) => [[m], [c]] as [Mail[], Content[]])(toMail(d, "drafts")));
    if (LIVE) void saveNow().catch(() => {});
  };
  /** Sending only sets a time. A short one can be called back; a later one is a scheduled send. Both survive a restart. */
  const send = (d: Draft) => {
    if (sending.current.has(d.id)) return setToast({ text: "That mail is already on its way." });
    const sendAt = d.sendAt ?? Date.now() + settings.mail.undoSeconds * 1000;
    keep({ ...d, sendAt, sending: false });
    void saveNow().catch(() => {});
    const answered = d.source && d.source.how !== "forward" ? byId.get(d.source.id)?.thread : undefined;
    const parked = answered === undefined ? [] : all.current.filter((x) => x.thread === answered && x.later);
    if (parked.length) put(parked.map((x) => ({ ...x, later: false })));
    setDraft(null);
    const cancel = () => { if (sending.current.has(d.id)) return setToast({ text: "Too late: it is already on its way." }); keep({ ...d, sendAt: undefined }); void saveNow().catch(() => {}); setDraft({ ...d, sendAt: undefined }); setToast(null); };
    setToast({ text: d.sendAt ? `Scheduled for ${new Date(sendAt).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" })}. It goes when Perch is open.` : "Sending…", undo: cancel, stays: !d.sendAt });
  };
  useEffect(() => {
    const tick = setInterval(() => {
      const due = all.current.filter((m) => m.folder === "drafts" && m.sendAt && m.sendAt <= Date.now());
      if (!due.length) { told_.current = false; return; }
      if (LIVE) {
        // Not until there is a way through: a send that might have left is never repeated.
        const waitSay = () => { if (!told_.current) { told_.current = true; setToast({ text: "Not sent yet. It goes as soon as Outlook can be reached." }); } };
        if (!online.current || !navigator.onLine) return waitSay();
        if (Date.now() < holdSends.current) return;
        for (const m of due) {
          const d = drafts.current.get(m.id);
          // Marked before anything is awaited: the next tick must not send it a second time.
          if (!d || sending.current.has(m.id)) continue;
          sending.current.add(m.id);
          drafts.current.set(m.id, { ...d, sending: true });
          // Written down as on its way first, so that quitting now cannot send it a second time.
          // It never left, so it stays queued with its time and is tried again.
          const keepBack = () => {
            drafts.current.set(m.id, { ...d, sending: false });
            holdSends.current = Date.now() + 15_000;
            void saveNow().catch(() => {});
            waitSay();
          };
          // Whatever goes wrong while only asking whether Outlook is there, nothing has been sent.
          void server.reachable().then(() => Promise.race([saveNow().catch(() => {}), new Promise((ok) => setTimeout(ok, 2000))]).then(() => server.send(d)).then(async () => {
            drafts.current.delete(m.id);
            // One that began as a draft in Outlook leaves that draft behind.
            if (server.ids.remote(m.id)) void server.destroy(m.id, true).catch(() => {});
            setMails((old) => old!.filter((x) => x.id !== m.id));
            setToast({ text: "Sent." });
            void saveNow().catch(() => {});
            // Outlook takes a moment to file the copy, so Sent is asked more than once.
            for (const wait of [1000, 5000, 15_000]) setTimeout(() => void server.sent().then(absorb, () => {}), wait);
          }, (error) => {
            if (error === "offline") return keepBack();
            drafts.current.set(m.id, { ...d, sendAt: undefined });
            setMails((old) => old!.map((x) => (x.id === m.id ? { ...x, sendAt: undefined } : x)));
            setToast({ text: `Not confirmed as sent: ${error === "lost" ? "the connection dropped" : String(error).slice(0, 100)}. Check Sent before trying again.`, stays: true });
          }), keepBack).finally(() => sending.current.delete(m.id));
        }
        return;
      }
      put(due.map((m) => ({ ...m, folder: "sent", sendAt: undefined, at: Date.now() })));
      setToast({ text: "Sent (sample only: nothing left this Mac)." });
    }, 1000);
    return () => clearInterval(tick);
  }, [put]);

  /** A conversation's name that survives a restart. */
  const lasting = (thread: number) => (LIVE ? server.ids.conversation(thread) ?? "" : String(thread));
  useEffect(() => {
    if (!mails || (LIVE && !synced) || !follows.length) return;
    const { due, left } = sift(follows, Date.now(), (key) => mails.filter((m) => lasting(m.thread) === key), ME);
    if (left.length !== follows.length) setFollows(left);
    for (const f of due) {
      setToast({ text: `No answer yet: ${f.subject}`, stays: true });
      void notify("No answer yet", f.subject, { kind: "follow", key: f.subject }).catch(() => {});
    }
  }, [mails, synced, now, follows]);
  const awaitReply = (m: Mail, days: number) => {
    setFollows([...follows.filter((f) => f.key !== lasting(m.thread)), { key: lasting(m.thread), subject: m.subject, since: m.at, due: Date.now() + days * DAY }]);
    setToast({ text: `You will be reminded in ${days} days if nobody answers, while Perch is open.` });
  };
  const toggleNotify = (m: Mail) => {
    const on = !notifyFrom.includes(m.email);
    setNotifyFrom(on ? [...notifyFrom, m.email] : notifyFrom.filter((e) => e !== m.email));
    setToast({ text: on ? `You will be notified of new mail from ${m.from}, while Perch is open.` : `No more notifications for ${m.from}.` });
  };
  /** Only ever on a click: the list's own address is opened, or a mail to it is started for you to send. */
  const unsubscribe = (m: Mail) => void server.unsubscribeLink(m.id).then((link) => {
    if (!link) return setToast({ text: "This mail does not say how to unsubscribe." });
    if (link.startsWith("https:")) return openUrl(link);
    const [to, query = ""] = link.slice(7).split("?");
    setDraft({ ...blank(newId()), to: decodeURIComponent(to), subject: new URLSearchParams(query).get("subject") ?? "unsubscribe" });
  }).catch(() => setToast({ text: "Could not read how to unsubscribe." }));

  // The unread count of the inbox, on the Dock icon.
  const unreadBadge = counts.inbox ?? 0;
  useEffect(() => { if (isTauri()) void getCurrentWindow().setBadgeCount(unreadBadge || undefined).catch(() => {}); }, [unreadBadge]);
  // A file let go outside the compose box must not replace the app with the file.
  useEffect(() => {
    const stop = (e: DragEvent) => { if (e.dataTransfer?.types.includes("Files")) e.preventDefault(); };
    addEventListener("dragover", stop);
    addEventListener("drop", stop);
    return () => { removeEventListener("dragover", stop); removeEventListener("drop", stop); };
  }, []);

  // Reminders, for meetings of your own and ones you were asked to. Each fires once.
  useEffect(() => {
    let done: string[] = [];
    try { done = JSON.parse(localStorage.getItem("reminded") ?? "[]"); } catch { /* start again */ }
    for (const { event: e, key, starting } of dueMeetings(agenda, Date.now(), done)) {
      const body = `${starting ? "Starting now" : e.isAllDay ? "All day" : time(e.start)}${e.where ? ` · ${e.where}` : ""}`;
      setToast({ text: `${e.title}: ${body}`, stays: true, join: e.join });
      void notify(e.title, body, { kind: "meeting", key: `${key}${starting ? ":start" : ""}`, join: e.join }).catch(() => {});
    }
    localStorage.setItem("reminded", JSON.stringify(done.slice(-200)));
  }, [agenda, now]);

  /** A sent mail opened again as a new one; the original stays as it was. */
  const sendAgain = (m: Mail) => void whole(m.id).then((c) => setDraft({ ...fromMail(m, c), id: newId(), thread: newId(), sendAt: undefined }), () => setToast({ text: "Could not fetch that mail." }));
  const write = (how: "reply" | "all" | "forward") => { if (current) void whole(current.id).then(async (c) => {
      // A meeting request often carries no text: its time and place are what was being answered.
      const event = LIVE && c.eventId ? await server.meetingOf(c.eventId).then((got) => got.meeting, () => undefined) : undefined;
      const about: [string, string][] = event ? [["When", `${dayOf.format(event.start)}, ${time(event.start)} – ${time(event.end)}`], ...(event.where ? [["Where", event.where] as [string, string]] : [])] : [];
      setDraft(signed(reply({ ...current, ...c, html: c.html && tidy(c.html) }, how, newId(), about), signature(settings.signReply)));
    }, () => setToast({ text: "Could not fetch that mail, so no reply was started." })); };
  useEffect(() => {
    const own = open === null ? undefined : all.current.find((m) => m.id === open);
    if (!own) return setExpanded([]);
    const unread = all.current.filter((m) => m.thread === own.thread && m.unread && m.folder !== "drafts");
    setExpanded([own.id, ...unread.map((m) => m.id)]);
    if (unread.length && settings.mail.markRead) put(unread.map((m) => ({ ...m, unread: false })));
  }, [open]);
  const showMail = (id: number) => { const m = byId.get(id); if (!m) return; go(m.folder); setTab(isOther(m, choices) ? "other" : "focused"); setOpen(id); };
  // A clicked notification waits here until what it points at has been read in.
  const [clicked, setClicked] = useState<About | null>(null);
  useEffect(() => onNoticeClick(setClicked), []);
  useEffect(() => {
    // This session's number for it; the notice may be from before the last launch.
    const id = clicked?.kind === "mail" ? server.ids.known(clicked.key) ?? Number(clicked.key) : 0;
    if (!clicked || (clicked.kind === "mail" && !byId.has(id))) return;
    if (clicked.kind === "mail") showMail(id);
    else go(clicked.kind === "meeting" ? "calendar" : clicked.kind === "follow" ? "sent" : "inbox");
    setClicked(null);
  }, [clicked, byId]);
  const sortSender = (mail: Mail) => {
    const to = isOther(mail, choices) ? "focused" : "other";
    setChoices({ ...choices, [mail.email]: to });
    setToast({ text: `Mail from ${mail.from} now goes to ${to === "other" ? "Other" : "Focused"}.` });
  };

  const changeEvents = (next: Meeting[], text: string) => { const was = own; setOwn(next); undoable(text, () => setOwn(was)); };
  const refresh = () => server.calendar().then(setTheirs);
  const failed = (what: string) => (error: unknown) => setToast({ text: `${what}: ${String(error).slice(0, 80)}` });
  const saveEvent = (event: Meeting, replaces?: string) => {
    setEditing(null);
    if (!LIVE) return changeEvents(store(own, event, replaces), `Saved “${event.title}” for ${when(event.start)}`);
    if (event.recurrence) return setToast({ text: "Repeating events can't be saved to Outlook yet." });
    const known = theirs.find((e) => e.id === event.id);
    // Only the first lines of a description are held here: sending them back unchanged would cut it short.
    // Compared with what the form was opened with, not with what a later check has brought in.
    const before = editing ? toMeeting(editing) : event;
    void (known ? server.updateEvent({ ...before, rooms: known.rooms }, { ...event, rooms: known.rooms }) : server.createEvent(event)).then(({ id, join }) => {
      setToast(event.online && !before.join && !join ? { text: `Saved “${event.title}”, but Outlook gave it no Teams link.`, stays: true } : { text: `Saved “${event.title}” in Outlook` });
      setTheirs((all) => [...all.filter((e) => e.id !== id), { ...known, ...event, id, ...(join ? { join } : {}) }].sort((a, b) => a.start - b.start));
      void refresh().catch(() => {});
    }, (error) => {
      // What was typed comes back if it could not be saved.
      setEditing(editEvent(event, theirs, false)); failed("Outlook did not save the event")(error);
    });
  };
  const owner: Owner = {
    edit: (e, series) => {
      if (!LIVE) return setEditing(editEvent(e, own, series));
      // The whole description is fetched first, so that saving cannot cut it down to its first lines.
      void server.eventNotes(e.id).then((notes) => { setTheirs((all) => all.map((x) => (x.id === e.id ? { ...x, notes } : x))); setEditing(editEvent({ ...e, notes }, theirs, series)); }, failed("Could not fetch that event"));
    },
    drop: (e, series) => {
      if (!LIVE) return changeEvents(without(own, series ? e.seriesId! : e.id), `Deleted “${e.title}”`);
      void confirm({ title: series ? `Delete every “${e.title}”?` : `Delete “${e.title}”?`, body: series ? "The whole series is removed from your Outlook calendar." : "It is removed from your Outlook calendar.", action: series ? "Delete series" : "Delete", final: true })
        .then((yes) => { if (yes) void server.deleteEvent(e.id).then(refresh).catch(failed("Outlook did not delete the event")); });
    },
  };
  const fresh = (start?: number, end?: number, fill: Partial<EventDraft> = {}) => setEditing(newEvent(start, end, fill, settings.calendar.reminder, settings.calendar.minutes));
  const schedule = (m: Mail) => fresh(undefined, undefined, {
    title: m.subject.replace(/^((re|fw):\s*)+/i, ""), guests: [...new Set([m.email, ...m.to, ...m.cc])].filter((a) => a !== ME).join(", "), online: true,
  });

  const ICON_OF: Record<string, typeof Flag02Icon> = { new: PencilEdit02Icon, myday: Calendar03Icon, keys: Settings02Icon, again: ArrowTurnForwardIcon, sweep: Delete02Icon, ignore: Alert02Icon, sort: ArrowRight01Icon, from: Mail01Icon, reply: MailReplyAll01Icon, all: MailReplyAll01Icon, fwd: ArrowTurnForwardIcon, archive: ArchiveArrowDownIcon, delete: Delete02Icon, flag: Flag02Icon, pin: PinIcon, snooze: Clock01Icon, meet: Calendar03Icon, event: Calendar03Icon, cal: Calendar03Icon, settings: Settings02Icon, themes: PaintBoardIcon, rules: Settings02Icon, rule: Settings02Icon, report: Alert02Icon, block: Alert02Icon };
  const command = (id: string, label: string, group: string, run: () => void, shortcut?: string) => ({ id, label, group, shortcut, run, icon: ICON_OF[id] || id.startsWith("f-") ? <HugeiconsIcon icon={ICON_OF[id] ?? Folder01Icon} size={16} /> : undefined });
  const commands = palette ? [
    ...(current ? [
      command("reply", "Reply", "This mail", () => write("reply"), "R"), command("all", "Reply all", "This mail", () => write("all"), "A"), command("fwd", "Forward", "This mail", () => write("forward"), "F"),
      command("archive", "Archive", "This mail", () => move(current, "archive"), "E"), command("delete", "Delete", "This mail", () => move(current, "deleted"), "#"),
      command("flag", current.flagged ? "Remove flag" : "Flag", "This mail", () => change(current.id, { flagged: !current.flagged }), "S"),
      command("pin", current.pinned ? "Unpin" : "Pin to top", "This mail", () => change(current.id, { pinned: !current.pinned }), "P"),
      command("later", current.later ? "Remove from Reply later" : "Reply later", "This mail", () => replyLater(current), "H"),
      command("snooze", "Snooze until tomorrow", "This mail", () => snooze(current, tomorrow(Date.now())), "B"),
      ...(current.email === ME ? [command("again", "Send again", "This mail", () => sendAgain(current))] : []),
      command("meet", "Schedule meeting", "This mail", () => schedule(current)),
      command("rule", "Create rule from this mail", "This mail", () => ruleFrom(current)),
      command("sweep", `Sweep mail from ${current.from}`, "This mail", () => (setSweepHow("delete"), setSweeping(current))),
      command("block", `Block ${current.email}`, "This mail", () => block(current)),
      command("ignore", "Ignore conversation", "This mail", () => ignore(current)),
      command("sort", `Move sender to ${isOther(current, choices) ? "Focused" : "Other"}`, "This mail", () => sortSender(current)),
      command("report", "Report phishing", "This mail", () => report(current), "!"),
      command("from", `All mail from ${current.from}`, "This mail", () => { go("inbox"); setSender(current.email); }),
    ] : []),
    command("new", "New mail", "Go", compose, "C"), command("cal", "Calendar", "Go", () => go("calendar")),
    command("event", "New event", "Go", () => fresh()), command("rules", "Rules", "Go", () => showSettings("Rules")),
    command("myday", myDay ? "Hide My Day" : "Show My Day", "Go", () => setMyDay(!myDay), "D"), command("settings", "Settings", "Go", () => showSettings("Mail")),
    command("themes", "Themes", "Go", () => showSettings("Appearance")), command("keys", "Keyboard shortcuts", "Go", () => showSettings("Shortcuts"), "?"),
    ...tree.sections.flatMap((s) => s.folders.map((f) => command(`f-${f}`, nameOf(tree, f), "Folders", () => go(f)))),
  ] : [];
  const runCommand = (item: CommandItem) => { setPalette(false); commands.find((c) => c.id === item.id)?.run(); };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (draft || editing || document.querySelector(".event-read")) return;
      if (sweeping) { if (e.key === "Escape") setSweeping(null); return; }
      if (e.metaKey && e.key === "k") { e.preventDefault(); setPalette((v) => !v); return; }
      if (palette) { if (e.key === "Escape") setPalette(false); return; }
      const target = e.target as HTMLElement, typing = target.matches?.("input, textarea, select, [contenteditable]");
      if (settingsAt) { if (e.key === "Escape") { if (ruleDraft) setRuleDraft(null); else setSettingsAt(null); } return; }
      if (e.key === "Escape") { if (picked.length) setPicked([]); else if (wide) setWide(false); else if (target === box.current) { setQuery(""); box.current!.blur(); } return; }
      if (e.key === "/" && !typing) { e.preventDefault(); setWide(false); if (view === "calendar") go("inbox"); setTimeout(() => box.current?.select()); return; }
      if (e.metaKey && e.key === "\\") { e.preventDefault(); setSide((v) => !v); return; }
      if (target === box.current && (e.key === "Enter" || e.key === "ArrowDown")) { e.preventDefault(); box.current!.blur(); select(0); return; }
      if (e.metaKey && e.key === "a" && !typing && view !== "calendar") { e.preventDefault(); setPicked(items.filter(bulkable).map((x) => x.mail.id)); return; }
      if (e.metaKey && !e.shiftKey && e.key === "z" && !typing) { e.preventDefault(); undos.current.pop()?.(); return; }
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "c") { e.preventDefault(); compose(); }
      else if (e.key === "d") setMyDay(!myDay);
      else if (e.key === "?") showSettings("Shortcuts");
      else if (e.key === "z") undos.current.pop()?.();
      else if (view === "calendar") return;
      else if (e.key === "j" || e.key === "ArrowDown") { e.preventDefault(); select(at + 1); }
      else if (e.key === "k" || e.key === "ArrowUp") { e.preventDefault(); select(at - 1); }
      else if (picked.length && e.key === "e") bulk({ folder: "archive" }, "Archived");
      else if (picked.length && e.key === "#") bulk({ folder: "deleted" }, "Deleted");
      else if (!current) return;
      else if (e.key === "ArrowRight" || e.key === "ArrowLeft") { if (items[at]?.size > 1 || items[at]?.child) { e.preventDefault(); fold(current.thread, e.key === "ArrowRight"); } }
      else if (e.key === "x") pickRow(at, false);
      else if (e.key === "Enter" && (!target.matches?.("button") || target.matches(".row"))) { e.preventDefault(); setWide((v) => !v); }
      else if (e.key === "p") change(current.id, { pinned: !current.pinned });
      else if (e.key === "e") move(current, "archive");
      else if (e.key === "#") move(current, "deleted");
      else if (e.key === "!") report(current);
      else if (e.key === "s") change(current.id, { flagged: !current.flagged });
      else if (e.key === "h") replyLater(current);
      else if (e.key === "b") snooze(current, tomorrow(Date.now()));
      else if (e.key === "u") change(current.id, { unread: !current.unread });
      else if (e.key === "r") { e.preventDefault(); write("reply"); }
      else if (e.key === "a") { e.preventDefault(); write("all"); }
      else if (e.key === "f") { e.preventDefault(); write("forward"); }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  });
  useEffect(() => {
    if (!toast || toast.stays) return;
    const t = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(t);
  }, [toast]);

  const answer = (mail: Mail, reply: Invite["answer"]) => { put([{ ...mail, invite: { ...mail.invite!, answer: reply } }]); setToast({ text: `Marked ${reply}. The organiser is told once connected.` }); };
  // Replying from the right-click menu opens the mail first.
  const [menu, setMenu] = useState<{ id: number; x: number; y: number } | null>(null);
  const waiting = useRef<{ id: number; how: "reply" | "all" | "forward" } | null>(null);
  useEffect(() => { if (waiting.current && current?.id === waiting.current.id) { write(waiting.current.how); waiting.current = null; } });
  const answerTo = (m: Mail, how: "reply" | "all" | "forward") => {
    // The mail already open changes nothing on screen, so it is answered at once.
    if (current?.id === m.id) return write(how);
    waiting.current = { id: m.id, how }; setDraft(null); setOpen(m.id);
  };
  const moveItems = (m: Mail): Item[] => [
    { label: `${isOther(m, choices) ? "Focused" : "Other"}, always for this sender`, run: () => sortSender(m) },
    ...tree.sections.flatMap((s) => s.folders).filter((f) => !VIRTUAL.includes(f) && f !== m.folder && f !== "drafts").map((f, i) => ({ label: nameOf(tree, f), line: !i, run: () => move(m, f) })),
  ];
  const snoozeItems = (m: Mail): Item[] => [["In 3 hours", now + 3 * HOUR], ["Tomorrow morning", tomorrow(now)], ["In a week", tomorrow(now) + 6 * DAY]].map(([label, until]) => ({ label: label as string, run: () => snooze(m, until as number) }));
  /** One list for the right-click and the ⋯ button. */
  const mailItems = (m: Mail): Item[] => {
    if (m.folder === "drafts") return [{ label: "Open", run: () => openDraft(m.id) }, { label: "Delete draft", danger: true, run: () => erase(m.id) }];
    const theirs_ = m.email !== ME;
    return [
      { label: "Reply", run: () => answerTo(m, "reply") }, { label: "Reply all", run: () => answerTo(m, "all") }, { label: "Forward", run: () => answerTo(m, "forward") },
      { label: m.unread ? "Mark as read" : "Mark as unread", line: true, run: () => change(m.id, { unread: !m.unread }) },
      { label: m.flagged ? "Remove flag" : "Flag", run: () => change(m.id, { flagged: !m.flagged }) },
      { label: m.pinned ? "Unpin" : "Pin", run: () => change(m.id, { pinned: !m.pinned }) },
      { label: "Archive", run: () => move(m, "archive") },
      { label: "Move to", children: moveItems(m) },
      { label: "Reply later", on: !!m.later, run: () => replyLater(m) },
      { label: "Snooze", children: snoozeItems(m) },
      { label: "Category", children: CATEGORIES.map((c) => ({ label: c, on: m.categories?.includes(c), run: () => categorise([m], c) })) },
      { label: "Original colours", line: true, on: original.includes(m.id), run: () => setOriginal((was) => (was.includes(m.id) ? was.filter((x) => x !== m.id) : [...was, m.id])) },
      { label: "Create rule…", line: true, run: () => ruleFrom(m) },
      { label: "Sweep this sender…", run: () => (setSweepHow("delete"), setSweeping(m)) },
      ...(theirs_ ? (settings.mail.notices === "chosen" ? [{ label: notifyFrom.includes(m.email) ? "Stop notifying me about sender" : "Notify me about this sender", run: () => toggleNotify(m) }] : []) : [{ label: "Send again", run: () => sendAgain(m) }, { label: "Remind me if no reply in 3 days", run: () => awaitReply(m, 3) }]),
      ...(LIVE && theirs_ ? [{ label: "Unsubscribe…", run: () => unsubscribe(m) }] : []),
      { label: "Ignore conversation", run: () => ignore(m) },
      ...(theirs_ ? [{ label: "Block sender", run: () => block(m) }, { label: "Report phishing", run: () => report(m) }] : []),
      { label: "Delete", line: true, danger: true, run: () => (m.folder === "deleted" ? erase(m.id) : move(m, "deleted")) },
    ];
  };
  // The web view's own menu only offers to reload. It is kept where there is text to copy or type.
  useEffect(() => {
    const quiet = (e: MouseEvent) => { if (!(e.target as Element).closest?.("input, textarea, [contenteditable=true], .body") && !String(getSelection())) e.preventDefault(); };
    addEventListener("contextmenu", quiet);
    return () => removeEventListener("contextmenu", quiet);
  }, []);
  const [inviting, setInviting] = useState<Meeting | null>(null);
  const bare = (subject: string) => subject.replace(/^((re|fw|accepted|declined|tentative|canceled|cancelled):\s*)+/i, "").trim().toLowerCase();
  const about = current && LIVE ? agenda.find((e) => bare(e.title) === bare(current.subject) && e.end > current.at) : undefined;
  // Outlook runs rules and blocks itself once it has them. Sent one change at a time, and only after a change.
  const outlookRules = () => [...settings.blocked.map((email) => newRule({ id: `block:${email}`, name: `Block ${email}`, when: { senderIs: email }, then: { moveToFolder: "junk" } })), ...settings.rules];
  const [earlier] = useState(() => outlookRules());
  const held = useRef(new Set(earlier.map((r) => JSON.stringify(r))));
  const [pushes, setPushes] = useState(0);
  const mirrored = useRef<{ last: string; queue: Promise<void> }>({ last: JSON.stringify(earlier), queue: Promise.resolve() });
  useEffect(() => {
    if (!LIVE || !synced) return;
    const rules = outlookRules(), what = JSON.stringify(rules);
    if (mirrored.current.last === what) return;
    mirrored.current.last = what;
    mirrored.current.queue = mirrored.current.queue.then(() => server.mirrorRules(rules, held.current)).then(
      (refused) => { setPushes((n) => (n < 0 ? n : -n - 1)); if (refused.length) setToast({ text: `Outlook can't run ${refused.join(", ")}: it needs a condition, an action and a folder that Outlook has.`, stays: true }); },
      () => { mirrored.current.last = ""; setToast({ text: "Outlook did not take the rules. Change one to try again.", stays: true }); });
  }, [synced, settings.rules, settings.blocked, pushes > 0 ? pushes : 0]);
  /** For one made before, or one Outlook did not take the first time. */
  const toOutlook = (id: string) => {
    const rule = outlookRules().find((r) => r.id === id);
    if (rule) held.current.delete(JSON.stringify(rule));
    mirrored.current.last = "";
    setPushes((n) => Math.abs(n) + 1);
  };
  const first = Math.max(0, Math.floor(scroll / ROW) - 10);
  const visible = items.slice(first, first + Math.ceil(height / ROW) + 20);
  // The end of the list: ask for what is further back.
  const asking = useRef(""), ended = useRef(new Set<string>());
  useEffect(() => {
    if (!LIVE || !synced || query || first + visible.length < items.length - 5 || asking.current || ended.current.has(view) || !server.destination(view)) return;
    const have = all.current.filter((m) => m.folder === view).length;
    asking.current = view;
    void server.older(view, have).then((got) => { if (got.length) absorb(got); else ended.current.add(view); }, () => {}).finally(() => { asking.current = ""; });
  }, [synced, view, first, items.length, query]);
  // Bodies of what is likely to be opened next: the mails around the open one, then the newest unread.
  useEffect(() => {
    if (!LIVE || !synced) return;
    const t = setTimeout(() => {
      const row = rowOf(open);
      const near = row < 0 ? [] : [1, 2, -1, 3].flatMap((by) => items[row + by]?.mail.id ?? []);
      void server.prefetch([...near, ...items.slice(0, 30).map((x) => x.mail.id)]);
    }, 400);
    return () => clearTimeout(t);
  }, [synced, open, view, items.length]);
  const conflict = current?.invite && clash(agenda, current.invite, `m${current.id}`);
  const icon = (i: typeof Flag02Icon, size = 16) => <HugeiconsIcon icon={i} size={size} />;
  const title = query.trim() ? "Search" : nameOf(tree, view);
  const moveOptions = (from?: string) => tree.sections.map((s) => <optgroup key={s.id} label={s.name}>{s.folders.filter((f) => !VIRTUAL.includes(f) && f !== from).map((f) => <option key={f} value={f}>{nameOf(tree, f)}</option>)}</optgroup>);
  const zoomed = wide && !!current && !settingsAt && view !== "calendar";
  // Writing takes the reading side of the mail view; elsewhere it takes the window.
  const inline = !!draft && !settingsAt && view !== "calendar";
  const writing = draft && <Compose key={draft.id} start={draft} people={people} signatures={settings.signatures} templates={settings.templates.map((t) => ({ ...t, html: tidy(t.html) }))} full={!inline || zoom}
    expand={!settingsAt && view !== "calendar" ? () => setZoom((v) => !v) : undefined} save={keep} send={send} close={() => setDraft(null)} saved={(mails ?? []).some((m) => m.id === draft.id)} discard={(d) => { erase(d.id, true); setDraft(null); }} />;
  const rail = (label: string, i: typeof Flag02Icon, on: boolean, run: () => void) => <button title={label} aria-label={label} aria-current={on} onClick={run}>{icon(i, 18)}</button>;

  return (
    <div className={`shell${isTauri() ? " native" : ""}${zoomed ? " zoomed" : ""}`} data-tauri-drag-region>
      <nav className="rail" data-tauri-drag-region>
        {rail("Mail", Mail01Icon, !settingsAt && view !== "calendar", () => (view === "calendar" ? go("inbox") : setSettingsAt(null)))}
        {rail("Calendar", Calendar03Icon, !settingsAt && view === "calendar", () => go("calendar"))}
        <span className="grow" data-tauri-drag-region />
        {rail("Themes", PaintBoardIcon, settingsAt === "Appearance", () => showSettings("Appearance"))}
        {rail("Settings", Settings02Icon, !!settingsAt && settingsAt !== "Appearance", () => showSettings("Mail"))}
        {rail("Show or hide sidebar (⌘\\)", SidebarLeft01Icon, false, () => setSide((v) => !v))}
      </nav>
      {settingsAt ? (
        <Settings account={address} status={status} reconnect={() => void server.connect(false).then(() => location.reload(), failed("Could not sign in"))} value={settings} set={setSettings} section={settingsAt} go={setSettingsAt} close={() => setSettingsAt(null)} theming={theming} setTheming={setTheming} shown={shown}
          tree={tree} editing={ruleDraft} edit={setRuleDraft} toOutlook={toOutlook} runRules={(r) => void runRules(r)} matching={matching} />
      ) : (
        <>
          {side && !zoomed && <Sidebar account={address} note={LIVE ? status : "Sample mail. Connect Outlook…"} openAccount={() => showSettings("Account")} tree={tree} setTree={setTree} counts={counts} current={query || view === "calendar" ? "" : view} go={go}
            drop={(folder) => { const m = byId.get(dragging.current!); if (picked.includes(dragging.current!)) bulk({ folder }, `Moved to ${nameOf(tree, folder)}`); else if (m) move(m, folder); }}
            emptyFolder={(id) => put(all.current.filter((m) => m.folder === id).map((m) => ({ ...m, folder: "archive" })))}
            calendar={view === "calendar" ? <><MiniMonth day={day} pick={setDay} weekStart={settings.calendar.weekStart} list={agenda} /><div className="upcoming"><h3>Coming up</h3>{agenda.filter((e) => e.end > now).slice(0, 6).map((e) => <button key={e.id} onClick={() => setDay(startOfDay(e.start))}><b>{e.title}</b><small>{dayOf.format(e.start)}, {time(e.start)}</small></button>)}</div></> : undefined} />}
          {view === "calendar" ? (
            <section className="wide panel-island">
              <Calendar list={agenda} open={showMail} owner={owner} create={(start, end) => fresh(start, end)} set={settings.calendar} day={day} setDay={setDay} add={() => fresh()} />
            </section>
          ) : (
            <>
              {!(wide && current) && <section className="column panel-island">
                <header data-tauri-drag-region className="title">
                  <h2>{title}</h2><small>{counts[view] && !query ? `${counts[view]} unread` : ""}</small><span className="grow" data-tauri-drag-region />
                  <NewButton mail={compose} event={() => fresh()} />
                </header>
                {soon && <div className="next-up" role="status">
                  <span><b>{soon.start > now ? `In ${Math.ceil((soon.start - now) / 60_000)} min` : "Now"}</b> · {soon.title}</span>
                  {soon.join && <button className="chip primary" onClick={() => openLink(soon.join!)}>Join</button>}
                  <button className="icon" aria-label="Hide" onClick={() => setHidden((h) => [...h, `${soon.id}:${soon.start}`])}>×</button>
                </div>}
                <div className="search">
                  <input ref={box} type="search" value={query} placeholder="Search mail  /" spellCheck={false} autoCorrect="off" onChange={(e) => { setQuery(e.target.value); top(); }} />
                </div>
                {tabbed && <div className="tabs"><SegmentedControl fullWidth label="Inbox" value={tab} onValueChange={(v) => { setTab(v as "focused" | "other"); setOpen(null); top(); }}
                  options={[{ value: "focused", label: "Focused", accessory: focusedUnread ? <small>{focusedUnread}</small> : undefined }, { value: "other", label: "Other", accessory: otherUnread ? <small>{otherUnread}</small> : undefined }]} /></div>}
                {picked.length ? (
                  <div className="filters bulk" role="toolbar" aria-label="Selected mail">
                    <b>{picked.length} selected</b>
                    <button className="chip" onClick={() => bulk({ folder: "archive" }, "Archived")}>Archive</button>
                    <button className="chip" onClick={() => bulk({ folder: "deleted" }, "Deleted")}>Delete</button>
                    <button className="chip" onClick={() => bulk({ unread: !chosen.some((m) => m.unread) }, chosen.some((m) => m.unread) ? "Marked read" : "Marked unread")}>{chosen.some((m) => m.unread) ? "Read" : "Unread"}</button>
                    <button className="chip" onClick={() => bulk({ flagged: !chosen.every((m) => m.flagged) }, "Flag changed")}>Flag</button>
                    <Select action aria-label="Move selected" value="" onChange={(e) => e.target.value && bulk({ folder: e.target.value }, `Moved to ${nameOf(tree, e.target.value)}`)}><option value="">Move</option>{moveOptions(view)}</Select>
                    <Select action aria-label="Categorise selected" value="" onChange={(e) => { if (e.target.value) { categorise(chosen, e.target.value); setPicked([]); } }}><option value="">Category</option>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}<option value="none">Clear</option></Select>
                    <button className="chip" onClick={() => setPicked(picked.length === items.filter(bulkable).length ? [] : items.filter(bulkable).map((x) => x.mail.id))}>{picked.length === items.filter(bulkable).length ? "None" : "All"}</button>
                    <button className="icon" aria-label="Stop selecting" onClick={() => setPicked([])}>×</button>
                  </div>
                ) : (
                  <div className="filters">
                    <button className="pill" aria-pressed={unreadOnly} onClick={() => { setUnreadOnly((v) => !v); top(); }}>Unread</button>
                    <button className="pill" aria-pressed={filesOnly} onClick={() => { setFilesOnly((v) => !v); top(); }}>Has file</button>
                    <FromFilter value={sender} people={senders} pick={(email) => { setSender(email); top(); }} />
                    <Select className="pill" data-on={!!since} aria-label="Date" value={since} onChange={(e) => { setSince(Number(e.target.value)); top(); }}><option value={0}>Any date</option>
                      <option value={startOfDay(now)}>Today</option><option value={startOfDay(now) - 7 * DAY}>Past week</option><option value={startOfDay(now) - 30 * DAY}>Past month</option><option value={startOfDay(now) - 365 * DAY}>Past year</option></Select>
                  </div>
                )}
                <div className={`list ${settings.mail.density}${picked.length ? " picking" : ""}`} ref={list} role="listbox" aria-label="Messages" onScroll={(e) => setScroll(Math.floor(e.currentTarget.scrollTop / ROW) * ROW)}>
                  <div style={{ height: items.length * ROW, position: "relative" }}>
                    {visible.map(({ mail: m, size, child, group }, i) => (
                      <div key={m.id} data-id={m.id} className="slot-row" style={{ top: (first + i) * ROW, height: ROW }}>
                        <button className={`row${group.some((x) => x.unread) ? " unread" : ""}${child ? " child" : ""}${chosenIds.has(m.id) ? " picked" : ""}`} role="option" aria-selected={m.id === open}
                          onDoubleClick={() => { if (m.folder !== "drafts") setWide(true); }}
                          onContextMenu={(e) => { e.preventDefault(); setMenu({ id: m.id, x: e.clientX, y: e.clientY }); }}
                          draggable onDragStart={(e) => { dragging.current = m.id; e.dataTransfer.setData("text/plain", m.subject); }}
                          onClick={(e) => ((e.target as Element).closest(".fold") ? fold(m.thread) : e.metaKey || e.shiftKey ? pickRow(first + i, e.shiftKey) : select(first + i))}>
                          <Avatar name={m.from} />
                          <span className="from"><b>{m.folder === "drafts" ? `To ${m.to.join(", ")}` : child ? (m.email === ME ? "You" : m.from) : size > 1 ? participants(byThread.get(m.thread) ?? group, ME) : m.folder === "sent" ? `To ${m.to.join(", ")}` : m.from}</b>{size > 1 && <small className="fold" title={unfolded.includes(m.thread) ? "Hide messages (←)" : "Show messages (→)"}>{size}<HugeiconsIcon icon={unfolded.includes(m.thread) ? ArrowDown01Icon : ArrowRight01Icon} size={11} /></small>}</span>
                          <span className="subject">{m.importance === "high" || m.important ? <em>!</em> : null}{m.sendAt ? <mark>Sends {when(m.sendAt)} {time(m.sendAt)}</mark> : null}{external(m.email) && <mark>External</mark>}{m.categories?.map((c) => <u key={c} title={c} style={{ background: categoryColor(c) }} />)}{m.subject || "(no subject)"}</span>
                          <span className="marks">{m.pinned && icon(PinIcon, 13)}{m.flagged && icon(Flag02Icon, 13)}{m.files.length > 0 && icon(Attachment01Icon, 13)}<time>{when(m.at)}</time></span>
                          <span className="preview">{m.preview}</span>
                        </button>
                        {m.folder !== "drafts" && <button className="check" role="checkbox" aria-checked={chosenIds.has(m.id)} aria-label={`Select ${m.subject}`} onClick={(e) => pickRow(first + i, e.shiftKey)}>✓</button>}
                      </div>
                    ))}
                  </div>
                  {!items.length && <p className="empty">{mails === null ? "Opening…" : filtering || query ? "Nothing matches." : "Nothing here."}</p>}
                </div>
                <footer className="count"><span>{waitingFor ? `${waitingFor} change${waitingFor === 1 ? "" : "s"} waiting to reach Outlook` : status}</span><span>{items.length.toLocaleString()} {single ? "mails" : "threads"}</span></footer>
              </section>}
              {inline ? writing : <article className="reader panel-island">
                {current ? (
                  <>
                    <header data-tauri-drag-region className="tools">
                      {wide && <button className="tool back-out" title="Back (Esc)" onClick={() => setWide(false)}>‹ {title}</button>}
                      <button className="tool" title="Archive (E)" onClick={() => move(current, "archive")}>{icon(ArchiveArrowDownIcon)} Archive</button>
                      <MenuButton className="tool" label="Move to" items={() => moveItems(current)}>{icon(Folder01Icon)} Move</MenuButton>
                      <MenuButton className="tool" label="Snooze" items={() => snoozeItems(current)}>{icon(Clock01Icon)} Snooze</MenuButton>
                      <button className="icon" title="Flag (S)" aria-label="Flag" aria-pressed={current.flagged} onClick={() => change(current.id, { flagged: !current.flagged })}>{icon(Flag02Icon)}</button>
                      <button className="icon" title="Delete (#)" aria-label="Delete" onClick={() => (current.folder === "deleted" ? erase(current.id) : move(current, "deleted"))}>{icon(Delete02Icon)}</button>
                      <span className="grow" data-tauri-drag-region />
                      <button className="icon" title="Pin (P)" aria-label="Pin" aria-pressed={!!current.pinned} onClick={() => change(current.id, { pinned: !current.pinned })}>{icon(PinIcon)}</button>
                      <button className="icon" title="Expand (Enter)" aria-label="Expand" aria-pressed={wide} onClick={() => setWide(!wide)}>{icon(wide ? ArrowShrink01Icon : ArrowExpand01Icon)}</button>
                      <MenuButton className="icon" label="More" items={() => mailItems(current)}>⋯</MenuButton>
                    </header>
                    <div className="scroll">
                      <h1>{current.subject || "(no subject)"}</h1>
                      <div className="tags">
                        <span className="tag">{nameOf(tree, current.folder)}</span>
                        {current.label && <span className="tag warn">{current.label}</span>}
                        {current.categories?.map((c) => <button key={c} className="tag" title="Remove" onClick={() => categorise([current], c)}><u style={{ background: categoryColor(c) }} />{c}</button>)}
                        {external(current.email) && <button className="tag" title="Report phishing (!)" onClick={() => report(current)}>{icon(Alert02Icon, 12)} Report</button>}
                      </div>
                      <div className="cards">
                        {[...thread, current].sort((x, y) => x.at - y.at).map((m) => (
                          <Message key={m.id} own={original.includes(m.id)} mail={m} onMenu={(e) => { e.preventDefault(); setMenu({ id: m.id, x: e.clientX, y: e.clientY }); }} expanded={expanded.includes(m.id)} trusted={trusted.includes(m.email)} trust={() => setTrusted([...trusted, m.email])}
                            toggle={thread.length ? () => setExpanded(expanded.includes(m.id) ? expanded.filter((x) => x !== m.id) : [...expanded, m.id]) : undefined}>
                            {m.id === current.id && <>
                              {current.folder === "junk" && <div className="banner">
                                <span>{current.reported ? "You reported this." : "This is in Junk."} Phishing reports go to:</span>
                                <input type="email" placeholder="security address" aria-label="Report address" value={reportTo} onChange={(e) => setReportTo(e.target.value)} />
                                <button className="chip" onClick={() => move(current, "inbox")}>Not junk</button>
                              </div>}
                              {about && <div className="banner"><span>About the meeting “{about.title}”, {when(about.start)}, {time(about.start)}.</span><button className="chip" onClick={() => setInviting(about)}>Open invite</button></div>}
                              {current.invite && <div className="banner invite">
                                <span><b>{when(current.invite.start)}, {time(current.invite.start)} – {time(current.invite.end)}</b> · {current.invite.where}<br />{conflict ? `Clashes with ${conflict.title}` : "You are free then"}</span>
                                <span className="answers">{(["accepted", "tentative", "declined"] as const).map((a) => <button key={a} className="chip" aria-pressed={current.invite!.answer === a} onClick={() => answer(current, a)}>{{ accepted: "Accept", tentative: "Maybe", declined: "Decline" }[a]}</button>)}
                                {current.invite.join && current.invite.end > now && <button className="chip primary" onClick={() => openLink(current.invite!.join!)}>Join</button>}</span>
                              </div>}
                            </>}
                          </Message>
                        ))}
                      </div>
                      <div className="quick">
                        <button onClick={() => write(settings.mail.replyDefault)}>Reply to {current.from.split(" ")[0]}…</button>
                        <button className="tool" title="Reply all (A)" onClick={() => write("all")}>{icon(MailReplyAll01Icon)} Reply all</button>
                        <button className="tool" title="Forward (F)" onClick={() => write("forward")}>{icon(ArrowTurnForwardIcon)} Forward</button>
                        <button className="tool" title="Schedule a meeting with these people" onClick={() => schedule(current)}>{icon(Calendar03Icon)} Meet</button>
                      </div>
                    </div>
                  </>
                ) : <p className="empty">⌘K does anything · J and K move · Enter expands<br />X selects · E archives · C writes · ? lists every key</p>}
              </article>}
            </>
          )}
          {myDay && view !== "calendar" && !wide && <MyDay list={agenda} flagged={(mails ?? []).filter((m) => m.flagged && !["junk", "deleted"].includes(m.folder)).slice(0, 12)} tasks={tasks} setTasks={setTasks} openMail={showMail} unflag={(m) => change(m.id, { flagged: false })} close={() => setMyDay(false)} owner={owner} create={() => fresh()} />}
          {!myDay && view !== "calendar" && <button className="day-tab" title="My Day (D)" aria-label="Show My Day" onClick={() => setMyDay(true)}>{icon(Calendar03Icon)}</button>}
        </>
      )}
      {palette && <div className="scrim" onClick={(e) => e.target === e.currentTarget && setPalette(false)}><CommandPalette autoFocus label="Commands" placeholder="Type a command or folder" items={commands} onSelect={runCommand} onClose={() => setPalette(false)} /></div>}
      {sweeping && <div className="scrim" onClick={(e) => e.target === e.currentTarget && setSweeping(null)}>
        <form className="panel sweep" role="dialog" aria-label="Sweep" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); sweep(sweeping, f.get("how") as "delete", !!f.get("always")); }}>
          <header><b>Sweep {sweeping.from}</b><button type="button" className="icon" aria-label="Close" onClick={() => setSweeping(null)}>×</button></header>
          <div className="panel-body">
            <p>Their mail in {nameOf(tree, sweeping.folder)}:</p>
            {[["delete", "Delete all of it"], ["archive", "Archive all of it"], ["latest", "Keep the newest, delete the rest"], ["old", "Delete what is older than 10 days"]].map(([v, n]) => <label key={v} className="tick"><input type="radio" name="how" value={v} checked={sweepHow === v} onChange={() => setSweepHow(v)} /> {n}</label>)}
            {(sweepHow === "delete" || sweepHow === "archive") && <label className="tick"><input type="checkbox" name="always" /> Also make a rule that does this to their mail</label>}
          </div>
          <footer><button type="submit" className="chip primary">Sweep</button><span className="grow" /><button type="button" className="chip" onClick={() => setSweeping(null)}>Cancel</button></footer>
        </form>
      </div>}
      {!inline && writing}
      {editing && <EventEditor key={editing.id} start={editing} existing={(LIVE ? theirs : own).some((e) => e.id === editing.id)} agenda={agenda} people={people} save={saveEvent} close={() => setEditing(null)} />}
      {toast && <div className="toast" role="status">{toast.text}{toast.join && <button className="chip primary" onClick={() => { openLink(toast.join!); setToast(null); }}>Join</button>}{toast.undo && <button className="chip" onClick={toast.undo}>Undo</button>}{toast.stays && !toast.undo && <button className="chip" onClick={() => setToast(null)}>Dismiss</button>}</div>}
      {menu && byId.get(menu.id) && <Menu items={mailItems(byId.get(menu.id)!)} x={menu.x} y={menu.y} close={() => setMenu(null)} />}
      {inviting && <InviteView event={inviting} close={() => setInviting(null)} edit={inviting.mine ? () => { setInviting(null); owner.edit(inviting); } : undefined} />}
    </div>
  );
}
