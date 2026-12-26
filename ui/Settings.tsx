import { confirm } from "./confirm";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { DateField, Select } from "./controls";
import { onOutlook, disconnect, LIVE, useOutlook } from "./account";
import { useState, useEffect } from "react";
import { Rich, tidy } from "./Compose";
import { CATEGORIES } from "./EventEditor";
import { nameOf, VIRTUAL, type Tree } from "./folders";
import { notify } from "./notify";
import { REMINDERS } from "./repeat";
import { newRule, type Predicates, type Rule } from "./rules";
import type { Settings as All, Signature } from "./settings";
import { Themes, type Theming } from "./Themes";
import type { Mode } from "./theme/theme";

export const SECTIONS = ["Account", "Appearance", "Mail", "Writing", "Rules", "Blocked and ignored", "Calendar", "Automatic replies", "Shortcuts"] as const;
export type SectionName = (typeof SECTIONS)[number];

const ABOUT: Record<SectionName, string> = {
  Account: "Which mailbox Perch reads.",
  Appearance: "How Perch looks on this Mac.", Mail: "How the list and reading behave.", Writing: "Signatures and saved replies.",
  Rules: "Sort mail by itself. Rules run in this order.", "Blocked and ignored": "Blocked senders go to Junk, including new mail once connected. Ignoring moves only the mail you have now.",
  Calendar: "Your week, and what a new event starts with.", "Automatic replies": "What people hear while you are away.", Shortcuts: "Every key.",
};
const KEYS: [string, string][] = [["J / K", "Next / previous"], ["Enter / Esc", "Expand / back"], ["X", "Select"], ["→ / ←", "Show or hide a conversation"], ["⌘A", "Select all shown"], ["/", "Search"], ["⌘K", "Commands"], ["C", "New mail"], ["R / A / F", "Reply / all / forward"], ["E", "Archive"], ["#", "Delete"], ["S", "Flag"], ["P", "Pin"], ["U", "Read / unread"], ["H", "Reply later"], ["B", "Snooze"], ["!", "Report phishing"], ["Z or ⌘Z", "Undo"], ["Two-finger swipe", "Right archives, left deletes"], ["D", "My Day"], ["?", "This list"], ["⌘\\", "Sidebar"]];

export function Row({ title, about, children }: { title: string; about?: string; children: React.ReactNode }) {
  return <div className="setting"><span><b>{title}</b>{about && <small>{about}</small>}</span><span className="control">{children}</span></div>;
}
function Choice<T extends string | number | boolean>({ value, set, options }: { value: T; set: (v: T) => void; options: [T, string][] }) {
  return <span className="seg">{options.map(([v, name]) => <button key={String(v)} type="button" aria-pressed={value === v} onClick={() => set(v)}>{name}</button>)}</span>;
}

/** A named list of formatted texts: signatures and saved replies are both this. */
function Texts({ label, list, set }: { label: string; list: Signature[]; set: (l: Signature[]) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const add = () => { const id = `t${Date.now().toString(36)}`; set([...list, { id, name: `${label} ${list.length + 1}`, html: "" }]); setOpen(id); };
  const change = (id: string, patch: Partial<Signature>) => set(list.map((x) => (x.id === id ? { ...x, ...patch } : x)));
  return (
    <div className="card-group">
      {list.map((t) => (
        <div key={t.id} className="item">
          <div className="item-head">
            <button className="item-name" aria-expanded={open === t.id} onClick={() => setOpen(open === t.id ? null : t.id)}>{t.name}</button>
            <button className="chip" onClick={() => void confirm({ title: `Delete “${t.name}”?`, body: "It cannot be brought back.", action: "Delete", final: true }).then((yes) => { if (yes) set(list.filter((x) => x.id !== t.id)); })}>Delete</button>
          </div>
          {open === t.id && <>
            <input aria-label={`${label} name`} value={t.name} onChange={(e) => change(t.id, { name: e.target.value })} />
            <Rich key={t.id} html={t.html} label={`${label} text`} change={(html) => change(t.id, { html: tidy(html) })} />
          </>}
        </div>
      ))}
      <button className="add-row" onClick={add}>+ Add {label.toLowerCase()}</button>
    </div>
  );
}

function Conditions({ value, set }: { value: Predicates; set: (p: Predicates) => void }) {
  const text = (key: "senderIs" | "senderContains" | "recipientContains" | "subjectContains" | "bodyContains", label: string) =>
    <label className="field">{label}<input value={value[key] ?? ""} onChange={(e) => set({ ...value, [key]: e.target.value })} /></label>;
  const tick = (key: "sentToMe" | "sentOnlyToMe" | "sentCcMe" | "hasAttachments", label: string) =>
    <label className="tick"><input type="checkbox" checked={!!value[key]} onChange={(e) => set({ ...value, [key]: e.target.checked })} /> {label}</label>;
  return (
    <>
      <div className="fields">{text("senderIs", "From is exactly")}{text("senderContains", "From contains")}{text("recipientContains", "To or Cc contains")}{text("subjectContains", "Subject contains")}{text("bodyContains", "Body contains")}</div>
      <div className="ticks">{tick("sentToMe", "Sent to me")}{tick("sentOnlyToMe", "Only to me")}{tick("sentCcMe", "I am in Cc")}{tick("hasAttachments", "Has a file")}
        <Select aria-label="Importance is" value={value.importance ?? ""} onChange={(e) => set({ ...value, importance: e.target.value as Predicates["importance"] })}><option value="">Any importance</option><option value="high">High importance</option><option value="low">Low importance</option></Select>
      </div>
    </>
  );
}

function RuleEditor({ rule, tree, save, cancel }: { rule: Rule; tree: Tree; save: (r: Rule) => void; cancel: () => void }) {
  const [r, setR] = useState(rule);
  const then = (patch: Partial<Rule["then"]>) => setR({ ...r, then: { ...r.then, ...patch } });
  const empty = (o: object) => !Object.values(o).some((v) => (typeof v === "string" ? v.trim() : v));
  const missing = !r.name.trim() ? "Name the rule." : empty(r.when) ? "Add at least one condition." : empty(r.then) ? "Add at least one action." : "";
  return (
    <div className="card-group editor">
      <input autoFocus placeholder="Rule name" aria-label="Rule name" value={r.name} onChange={(e) => setR({ ...r, name: e.target.value })} />
      <h4>When all of these are true</h4>
      <Conditions value={r.when} set={(when) => setR({ ...r, when })} />
      <details open={!empty(r.except)}><summary>Except when any of these is true</summary><Conditions value={r.except} set={(except) => setR({ ...r, except })} /></details>
      <h4>Then</h4>
      <div className="fields">
        <label className="field">Move to<Select value={r.then.moveToFolder ?? ""} onChange={(e) => then({ moveToFolder: e.target.value })}><option value="">Leave where it is</option>
          {tree.sections.flatMap((s) => s.folders).filter((f) => !VIRTUAL.includes(f) && f !== "inbox").map((f) => <option key={f} value={f}>{nameOf(tree, f)}</option>)}</Select></label>
        <label className="field">Category<Select value={r.then.assignCategory ?? ""} onChange={(e) => then({ assignCategory: e.target.value })}><option value="">None</option>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</Select></label>
        <label className="field">Importance<Select value={r.then.markImportance ?? ""} onChange={(e) => then({ markImportance: e.target.value as "" | "high" | "low" })}><option value="">Leave it</option><option value="high">High</option><option value="low">Low</option></Select></label>
      </div>
      <div className="ticks">
        <label className="tick"><input type="checkbox" checked={!!r.then.markAsRead} onChange={(e) => then({ markAsRead: e.target.checked })} /> Mark as read</label>
        <label className="tick"><input type="checkbox" checked={!!r.then.delete} onChange={(e) => then({ delete: e.target.checked })} /> Delete</label>
        <label className="tick"><input type="checkbox" checked={r.stop} onChange={(e) => setR({ ...r, stop: e.target.checked })} /> Stop processing more rules</label>
      </div>
      <footer><button className="chip primary" disabled={!!missing} onClick={() => save(r)}>Save rule</button><small>{missing}</small><span className="grow" /><button className="chip" onClick={cancel}>Cancel</button></footer>
    </div>
  );
}

export interface SettingsProps {
  account: string; status: string; reconnect: () => void;
  value: All; set: (next: All) => void; section: SectionName; go: (s: SectionName) => void; close: () => void;
  theming: Theming; setTheming: (t: Theming) => void; shown: Mode; tree: Tree;
  editing: Rule | null; edit: (r: Rule | null) => void; runRules: (rules: Rule[]) => void; toOutlook: (id: string) => void; matching: (r: Rule) => number;
}

export function Settings({ account, status, reconnect, value: s, set, section, go, close, theming, setTheming, shown, tree, editing, edit, runRules, toOutlook, matching }: SettingsProps) {
  const [atLogin, setAtLogin] = useState(false);
  useEffect(() => { if (isTauri()) void invoke<boolean>("login_get").then(setAtLogin, () => {}); }, []);
  // Asked again on coming back, since it is changed in System Settings.
  const [blocked, setBlocked] = useState(false);
  useEffect(() => {
    if (!isTauri()) return;
    const ask = () => void invoke<boolean>("notice_blocked").then(setBlocked, () => {});
    ask();
    addEventListener("focus", ask);
    return () => removeEventListener("focus", ask);
  }, []);
  const mail = (patch: Partial<All["mail"]>) => set({ ...s, mail: { ...s.mail, ...patch } });
  const cal = (patch: Partial<All["calendar"]>) => set({ ...s, calendar: { ...s.calendar, ...patch } });
  const auto = (patch: Partial<All["auto"]>) => set({ ...s, auto: { ...s.auto, ...patch } });
  const saveRule = (r: Rule) => { set({ ...s, rules: s.rules.some((x) => x.id === r.id) ? s.rules.map((x) => (x.id === r.id ? r : x)) : [...s.rules, r] }); edit(null); };
  const shift = (i: number, by: number) => { const rules = [...s.rules]; [rules[i], rules[i + by]] = [rules[i + by], rules[i]]; set({ ...s, rules }); };
  const onOff: [boolean, string][] = [[true, "On"], [false, "Off"]];

  return (
    <>
      <nav className="side panel-island" data-tauri-drag-region>
        <button className="nav back" onClick={close}><span>‹ Back to mail</span></button>
        <h2>Settings</h2>
        {SECTIONS.map((n) => <button key={n} className="nav" aria-current={section === n} onClick={() => { edit(null); go(n); }}><span>{n}</span></button>)}
      </nav>
      <section className="settings panel-island">
        <div className="page">
          <h1>{section}</h1>
          <p className="lead">{ABOUT[section]}</p>
          {section === "Account" && <div className="card-group">
            <Row title={LIVE ? account || "Outlook" : "Sample mail"} about={LIVE ? status : "Nothing here is real. Connect to read your own Outlook mail."}>
              {LIVE ? <><button className="chip" onClick={reconnect}>Reconnect</button><button className="chip" onClick={() => void confirm({ title: "Disconnect Outlook?", body: "Drafts, scheduled sends and anything waiting to reach Outlook on this Mac are erased.", action: "Disconnect", final: true }).then((yes) => { if (yes) void disconnect(); })}>Disconnect</button></>
                : <button className="chip primary" disabled={!isTauri()} onClick={useOutlook}>Connect Outlook</button>}
            </Row>
            <Row title="What connecting does" about="Opens Microsoft's own sign-in page in a separate window. What you do here is done in Outlook: reading marks as read, and archive, delete, flag, send and calendar changes are real. The list and calendar are kept on this Mac, encrypted with a key in your Keychain. Rules and blocked senders are given to Outlook and run there, even when Perch is closed. Pin, snooze, Reply later, drafts and scheduled sends are only on this Mac, and scheduled mail needs Perch running. Offline, mail changes and sends wait and go when you are back; calendar changes and rules do not."><span /></Row>
          </div>}
          {section === "Appearance" && <Themes value={theming} set={setTheming} shown={shown} />}
          {section === "Mail" && <div className="card-group">
            {isTauri() && <Row title="Open at login" about="Starts in the menu bar. Closing the window keeps Perch running; Quit is in the menu bar."><input type="checkbox" aria-label="Open at login" checked={atLogin} onChange={(e) => { const on = e.target.checked; void invoke("login_set", { on }).then(() => setAtLogin(on), () => {}); }} /></Row>}
            <Row title="New mail notifications" about="Sender, subject and the first line. Chosen people are picked by right-clicking their mail."><Choice value={s.mail.notices} set={(notices) => mail({ notices })} options={[["all", "All"], ["chosen", "Chosen people"], ["off", "Off"]]} /></Row>
            {isTauri() && <Row title={blocked ? "macOS is blocking notifications" : "Check notifications"} about={blocked ? "Turn on Allow notifications for Perch in System Settings. Until then, no new mail or meeting notices appear." : "Sends one now."}>
              <span className="seg">{blocked ? <button type="button" onClick={() => void invoke("notice_settings")}>Open System Settings</button> : <button type="button" onClick={() => void notify("Perch", "Notifications are working.", { kind: "inbox", key: "test" }).catch(() => {})}>Send a test</button>}</span>
            </Row>}
            <Row title="List density" about="One line per conversation, or three with a preview."><Choice value={s.mail.density} set={(density) => mail({ density })} options={[["compact", "Compact"], ["cozy", "Cozy"]]} /></Row>
            <Row title="Group by conversation"><Choice value={s.mail.conversations} set={(conversations) => mail({ conversations })} options={onOff} /></Row>
            <Row title="Focused and Other" about="Newsletters and machine mail go to Other."><Choice value={s.mail.focused} set={(focused) => mail({ focused })} options={onOff} /></Row>
            <Row title="Mark as read when opened"><Choice value={s.mail.markRead} set={(markRead) => mail({ markRead })} options={onOff} /></Row>
            <Row title="Undo send" about="How long a sent mail can be called back."><Choice value={s.mail.undoSeconds} set={(undoSeconds) => mail({ undoSeconds })} options={[[0, "Off"], [5, "5 s"], [10, "10 s"], [30, "30 s"]]} /></Row>
            <Row title="Reply button" about="What Reply to… at the foot of a mail does."><Choice value={s.mail.replyDefault} set={(replyDefault) => mail({ replyDefault })} options={[["reply", "Reply"], ["all", "Reply all"]]} /></Row>
          </div>}
          {section === "Writing" && <>
            <h3>Signatures</h3>
            <Texts label="Signature" list={s.signatures} set={(signatures) => set({ ...s, signatures })} />
            <div className="card-group">
              {([["signNew", "On new mail"], ["signReply", "On replies and forwards"]] as const).map(([key, title]) => (
                <Row key={key} title={title}><Select value={s[key]} onChange={(e) => set({ ...s, [key]: e.target.value })}><option value="">No signature</option>{s.signatures.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select></Row>
              ))}
            </div>
            <h3>Saved replies</h3>
            <Texts label="Reply" list={s.templates} set={(templates) => set({ ...s, templates })} />
          </>}
          {section === "Rules" && (editing ? <RuleEditor key={editing.id} rule={editing} tree={tree} save={saveRule} cancel={() => edit(null)} /> : <>
            <div className="card-group">
              {s.rules.map((r, i) => (
                <div key={r.id} className="item item-head">
                  <label className="tick"><input type="checkbox" aria-label={`${r.name} on`} checked={r.on} onChange={(e) => set({ ...s, rules: s.rules.map((x) => (x.id === r.id ? { ...x, on: e.target.checked } : x)) })} /></label>
                  <button className="item-name" onClick={() => edit(r)}>{r.name}<small>{r.when.bodyContains || r.except.bodyContains ? "Looks inside the mail" : `${matching(r)} in Inbox match`}</small></button>
                  <button className="icon" aria-label="Move up" disabled={!i} onClick={() => shift(i, -1)}>↑</button>
                  <button className="icon" aria-label="Move down" disabled={i === s.rules.length - 1} onClick={() => shift(i, 1)}>↓</button>
                  <button className="chip" onClick={() => runRules([{ ...r, on: true }])}>Run now</button>
                  {LIVE && !onOutlook(r.id) && <button className="chip" title="Only on this Mac" onClick={() => toOutlook(r.id)}>Send to Outlook</button>}
                  <button className="chip" onClick={() => void confirm({ title: "Delete this rule?", body: "Mail it already moved stays where it is.", action: "Delete", final: true }).then((yes) => { if (yes) set({ ...s, rules: s.rules.filter((x) => x.id !== r.id) }); })}>Delete</button>
                </div>
              ))}
              <button className="add-row" onClick={() => edit(newRule())}>+ Add rule</button>
            </div>
            {s.rules.length > 1 && <button className="chip primary" onClick={() => runRules(s.rules)}>Run all on Inbox</button>}
            <p className="note">Run now sorts the Inbox you have. When connected, rules you save are also given to Outlook, which runs them on new mail. One marked Send to Outlook is only on this Mac.</p>
          </>)}
          {section === "Blocked and ignored" && <>
            <div className="card-group">
              {s.blocked.map((email) => <div key={email} className="item item-head"><span className="item-name">{email}{LIVE && !onOutlook(`block:${email}`) && <small>Only on this Mac</small>}</span>{LIVE && !onOutlook(`block:${email}`) && <button className="chip" onClick={() => toOutlook(`block:${email}`)}>Send to Outlook</button>}<button className="chip" onClick={() => set({ ...s, blocked: s.blocked.filter((x) => x !== email) })}>Unblock</button></div>)}
              <input className="add-row" type="email" placeholder="Block an address and press Enter" aria-label="Block an address" onKeyDown={(e) => { const v = e.currentTarget.value.trim().toLowerCase(); if (e.key === "Enter" && v.includes("@") && !s.blocked.includes(v)) { set({ ...s, blocked: [...s.blocked, v] }); e.currentTarget.value = ""; } }} />
            </div>
            <div className="card-group"><Row title="Ignored conversations" about="Their mail is in Deleted."><span>{s.ignored.length}</span>{s.ignored.length > 0 && <button className="chip" onClick={() => set({ ...s, ignored: [] })}>Stop ignoring all</button>}</Row></div>
          </>}
          {section === "Calendar" && <div className="card-group">
            <Row title="Week starts on"><Choice value={s.calendar.weekStart} set={(weekStart) => cal({ weekStart })} options={[[1, "Monday"], [0, "Sunday"], [6, "Saturday"]]} /></Row>
            <Row title="Work days"><span className="seg">{["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map((n, d) => <button key={n} aria-pressed={s.calendar.workDays.includes(d)} onClick={() => cal({ workDays: s.calendar.workDays.includes(d) ? s.calendar.workDays.filter((x) => x !== d) : [...s.calendar.workDays, d] })}>{n}</button>)}</span></Row>
            <Row title="Day starts at"><Select value={s.calendar.dayStart} onChange={(e) => cal({ dayStart: Number(e.target.value) })}>{[5, 6, 7, 8, 9, 10, 11].map((h) => <option key={h} value={h}>{h}:00</option>)}</Select></Row>
            <Row title="New events last"><Choice value={s.calendar.minutes} set={(minutes) => cal({ minutes })} options={[[15, "15 m"], [30, "30 m"], [45, "45 m"], [60, "1 h"]]} /></Row>
            <Row title="Remind me" about="Reminders appear while Perch is open."><Select value={s.calendar.reminder} onChange={(e) => cal({ reminder: Number(e.target.value) })}>{REMINDERS.map(([v, n]) => <option key={v} value={v}>{n}</option>)}</Select></Row>
          </div>}
          {section === "Automatic replies" && <div className="card-group editor">
            <p className="hint">Not active: Perch does not set automatic replies in Outlook. What you write here is only kept.</p>
            <label className="tick"><input type="checkbox" checked={s.auto.on} onChange={(e) => auto({ on: e.target.checked })} /> Send automatic replies</label>
            <div className="fields"><label className="field">From<DateField label="From" value={s.auto.from.slice(0, 10)} onChange={(from) => auto({ from })} /></label><label className="field">Until<DateField label="Until" value={s.auto.until.slice(0, 10)} min={s.auto.from.slice(0, 10)} onChange={(until) => auto({ until })} /></label></div>
            <label className="field">Inside the company<textarea value={s.auto.inside} onChange={(e) => auto({ inside: e.target.value })} /></label>
            <label className="field">Everyone else<textarea value={s.auto.outside} onChange={(e) => auto({ outside: e.target.value })} /></label>
          </div>}
          {section === "Shortcuts" && <div className="card-group">{KEYS.map(([k, what]) => <Row key={k} title={what}><kbd>{k}</kbd></Row>)}</div>}
        </div>
      </section>
    </>
  );
}
