import { confirm } from "./confirm";
import { ArrowExpand01Icon, ArrowShrink01Icon, Attachment01Icon, Delete02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import DOMPurify from "dompurify";
import { DateField, Select, TimeField } from "./controls";
import { MenuButton, type Item } from "./Menu";
import { dayKey } from "./repeat";
import { useEffect, useRef, useState } from "react";
import { hold, LIVE } from "./account";
import { checks, escape, htmlOf, split, type Draft } from "./draft";
import { PeopleList, type Person } from "./people";
import type { Signature, Template } from "./settings";

const valid = (s: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s);
/** Written and pasted mail keeps simple formatting only: no styles, pictures or anything that runs. */
export const tidy = (html: string) => DOMPurify.sanitize(html, { ALLOWED_TAGS: ["b", "strong", "i", "em", "u", "p", "br", "div", "span", "ul", "ol", "li", "a", "blockquote", "h1", "h2", "h3", "h4", "table", "tbody", "thead", "tr", "td", "th", "hr"], ALLOWED_ATTR: ["href", "data-signature", "data-quote"] });
const later = (days: number, hour: number) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(hour, 0, 0, 0); return d.getTime(); };
const clockOf = (at: number) => new Date(at).toTimeString().slice(0, 5);
const stamp = (at: number) => new Date(at).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** A formatted-text box. It is filled once and then read, so the caret is never moved by a redraw. */
export function Rich({ html, label, change, focus, handle }: { html: string; label: string; change: (html: string, text: string) => void; focus?: boolean; handle?: React.RefObject<HTMLDivElement | null> }) {
  const own = useRef<HTMLDivElement>(null);
  const box = handle ?? own;
  useEffect(() => { box.current!.innerHTML = tidy(html); if (focus) box.current!.focus(); }, []);
  const read = () => change(box.current!.innerHTML, box.current!.innerText);
  const run = (command: string, value?: string) => { box.current!.focus(); document.execCommand(command, false, value); read(); };
  const tool = (command: string, name: string, face: React.ReactNode) => <button type="button" className="icon" title={name} aria-label={name} onMouseDown={(e) => e.preventDefault()} onClick={() => run(command)}>{face}</button>;
  return (
    <div className="rich">
      <div className="format">
        {tool("bold", "Bold (⌘B)", <b>B</b>)}{tool("italic", "Italic (⌘I)", <i>I</i>)}{tool("underline", "Underline (⌘U)", <u>U</u>)}
        {tool("insertUnorderedList", "Bulleted list", "•")}{tool("insertOrderedList", "Numbered list", "1.")}{tool("removeFormat", "Clear formatting", "⌫")}
      </div>
      <div ref={box} className="write" contentEditable role="textbox" aria-multiline="true" aria-label={label} suppressContentEditableWarning
        onInput={read}
        onPaste={(e) => {
          e.preventDefault();
          const rich = e.clipboardData.getData("text/html");
          run("insertHTML", rich ? tidy(rich) : htmlOf(e.clipboardData.getData("text/plain")));
        }}
        onDrop={(e) => { if (e.dataTransfer.files.length) return; e.preventDefault(); run("insertHTML", escape(e.dataTransfer.getData("text/plain"))); }} />
    </div>
  );
}

export function Compose({ start, people, signatures, templates, save, send, close, discard, saved, full, expand }: {
  start: Draft; people: Person[]; signatures: Signature[]; templates: Template[];
  save: (d: Draft) => void; send: (d: Draft) => void; close: () => void; discard: (d: Draft) => void; saved: boolean; full: boolean; expand?: () => void;
}) {
  // A scheduled mail is taken off the schedule while it is being changed.
  const [d, setD] = useState({ ...start, sendAt: undefined as number | undefined });
  const [was] = useState(start.sendAt);
  const [first] = useState(d);
  const [problem, setProblem] = useState("");
  const [bcc, setBcc] = useState(!!start.bcc);
  const [at, setAt] = useState<number | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const put = (patch: Partial<Draft>) => setD((old) => ({ ...old, ...patch }));
  // Saved when typing pauses, not on every key.
  const latest = useRef(save);
  latest.current = save;
  useEffect(() => { if (was) latest.current(first); }, []);
  useEffect(() => {
    if (d === first) return;
    const t = setTimeout(() => latest.current(d), 700);
    return () => clearTimeout(t);
  }, [d, first]);
  // Whatever takes this away (another mail, another view) keeps what was typed.
  const done = useRef(false), now = useRef(d);
  now.current = d;
  useEffect(() => () => { if (!done.current && now.current !== first) latest.current(now.current); }, []);
  const leave = () => { done.current = true; if (d !== first) save(d); close(); };
  /** Nothing is asked about a draft nothing was done to. */
  const bin = async () => {
    if ((saved || d !== first) && !(await confirm({ title: "Discard this draft?", body: "What you wrote cannot be brought back.", action: "Discard", final: true }))) return;
    done.current = true;
    discard(d);
  };
  const all = [...split(d.to), ...split(d.cc), ...split(d.bcc)];
  const bad = all.filter((a) => !valid(a));
  const blocked = !all.length || bad.length > 0;
  const trySend = async (sendAt?: number) => {
    if (blocked) return;
    const found = checks(d);
    if (found.length && !(await confirm({ title: "Send it anyway?", body: found.join("\n"), action: "Send anyway" }))) return;
    done.current = true;
    send({ ...d, sendAt });
  };
  const insert = (html: string) => { body.current!.focus(); document.execCommand("insertHTML", false, tidy(html)); put({ html: body.current!.innerHTML, text: body.current!.innerText }); };
  const signature = (id: string) => {
    const found = signatures.find((s) => s.id === id);
    let block = body.current!.querySelector("[data-signature]");
    if (!block) { block = document.createElement("div"); block.setAttribute("data-signature", ""); body.current!.insertBefore(block, body.current!.querySelector("[data-quote]")); }
    block.innerHTML = found ? tidy(found.html) : "";
    put({ html: body.current!.innerHTML, text: body.current!.innerText });
  };
  // A connected account needs the bytes: a file is listed only once they have been read.
  const attach = (chosen: File[]) => void Promise.all(chosen.map((f) => (LIVE ? hold(d.id, f) : Promise.resolve()).then(() => f.name))).then((names) => setD((old) => ({ ...old, files: [...new Set([...old.files, ...names])] })), (error) => setProblem(String(error)));
  const icon = (i: typeof Delete02Icon) => <HugeiconsIcon icon={i} size={16} />;
  const options = (): Item[] => [
    { label: "Signature", children: [...signatures.map((s) => ({ label: s.name, run: () => signature(s.id) })), { label: "No signature", run: () => signature("none") }] },
    { label: "Saved reply", children: templates.map((t) => ({ label: t.name, run: () => insert(t.html) })) },
    { label: "High importance", line: true, on: d.importance === "high", run: () => put({ importance: d.importance === "high" ? undefined : "high" }) },
    { label: "Low importance", on: d.importance === "low", run: () => put({ importance: d.importance === "low" ? undefined : "low" }) },
    { label: "Ask for a read receipt", on: !!d.receipt, run: () => put({ receipt: !d.receipt }) },
    { label: "Save draft and close", line: true, run: leave },
  ];
  const address = (key: "to" | "cc" | "bcc", label: string) =>
    <input autoFocus={key === "to" && !start.to} list="people" type="email" multiple placeholder={label} aria-label={label} value={d[key]} onChange={(e) => put({ [key]: e.target.value })} />;

  return (
    <div className={full ? "cover" : "compose-inline panel-island"} data-tauri-drag-region>
      <div className="compose-box" role="dialog" aria-label="Write mail"
        onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) e.preventDefault(); }}
        onDrop={(e) => { if (e.dataTransfer.files.length) { e.preventDefault(); attach([...e.dataTransfer.files]); } }}
        onPasteCapture={(e) => { const c = e.clipboardData; /* Office puts a picture of copied text beside the text: the text is what was meant. */ if (c.files.length && !(c.getData("text/html") && c.getData("text/plain"))) { e.preventDefault(); e.stopPropagation(); attach([...e.clipboardData.files]); } }}
        onKeyDown={(e) => { if (e.metaKey && e.key === "Enter") trySend(); if (e.key === "Escape") leave(); e.stopPropagation(); }}>
        <PeopleList id="people" people={people} />
        <div className="compose-top">
          <span className="send-split">
            <button className="chip primary" disabled={blocked} onClick={() => trySend()}>Send  ⌘↵</button>
            <Select action className="chip primary send-more" aria-label="Send later" value="" disabled={blocked} onChange={(e) => e.target.value === "pick" ? setAt(later(1, 9)) : trySend(Number(e.target.value))}>
              <option value="">{""}</option>
              {new Date().getHours() < 17 && <option value={later(0, 18)}>This evening, 6 PM</option>}
              <option value={later(1, 9)}>Tomorrow, 9 AM</option><option value={later(((8 - new Date().getDay()) % 7) || 7, 9)}>Monday, 9 AM</option><option value="pick">Pick a time…</option>
            </Select>
          </span>
          {at !== null && <><DateField label="Send on" value={dayKey(at)} min={dayKey(Date.now())} onChange={(v) => setAt(new Date(`${v}T${clockOf(at)}`).getTime())} />
            <TimeField label="Send at" value={clockOf(at)} onChange={(v) => setAt(new Date(`${dayKey(at)}T${v}`).getTime())} />
            <button className="chip" disabled={blocked || !(at > Date.now())} onClick={() => trySend(at)}>Schedule</button></>}
          <span className="grow" data-tauri-drag-region />
          <button className="icon" title="Attach files" aria-label="Attach" onClick={() => picker.current!.click()}>{icon(Attachment01Icon)}</button>
          <input ref={picker} type="file" multiple hidden onChange={(e) => { const chosen = [...e.target.files!]; e.target.value = ""; attach(chosen); }} />
          <MenuButton className="icon" label="More options" items={options}>⋯</MenuButton>
          <button className="icon" title="Discard" aria-label="Discard" onClick={() => void bin()}>{icon(Delete02Icon)}</button>
          {expand && <button className="icon" aria-label={full ? "Shrink" : "Fill the window"} title={full ? "Shrink" : "Fill the window"} onClick={expand}>{icon(full ? ArrowShrink01Icon : ArrowExpand01Icon)}</button>}
          <button className="icon" title="Close and keep the draft" aria-label="Close" onClick={leave}>×</button>
        </div>
        <div className="line flat">{address("to", "To")}{!bcc && <button type="button" className="chip" onClick={() => setBcc(true)}>Bcc</button>}</div>
        <div className="line flat">{address("cc", "Cc")}</div>
        {bcc && <div className="line flat">{address("bcc", "Bcc")}</div>}
        <div className="line flat"><input className="big" placeholder="Add a subject" aria-label="Subject" value={d.subject} onChange={(e) => put({ subject: e.target.value })} /></div>
        {was && <p className="hint">This was scheduled for {stamp(was)}. It is on hold until you send or schedule it again.</p>}
        {bad.length > 0 && <p className="hint">Not an address: {bad.join(", ")}</p>}
        {problem && <div className="banner danger"><span>{problem}</span></div>}
        {d.files.length > 0 && <div className="files">{d.files.map((f) => <button key={f} className="chip" title="Remove" onClick={() => put({ files: d.files.filter((x) => x !== f) })}>{f} ×</button>)}</div>}
        <Rich handle={body} html={start.html} label="Message" focus={!!start.to} change={(html, text) => put({ html, text })} />
      </div>
    </div>
  );
}
