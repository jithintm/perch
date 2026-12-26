import { useMemo, useState } from "react";
import { AUTOMATED } from "./focus";
import type { Mail } from "./mail";

export interface Person { name: string; email: string }

/** People worth suggesting, with the address they really use. Machines and junk are left out. */
export function peopleIn(mails: Mail[], me: string): Person[] {
  const found = new Map<string, string>();
  for (const m of mails.slice(0, 1500)) {
    if (m.folder === "junk" || m.folder === "deleted" || m.folder === "drafts" || m.email === me || AUTOMATED.test(m.email)) continue;
    if (!found.has(m.email)) found.set(m.email, m.from);
  }
  return [...found].map(([email, name]) => ({ name, email })).sort((a, b) => a.name.localeCompare(b.name));
}
export const PeopleList = ({ id, people }: { id: string; people: Person[] }) => <datalist id={id}>{people.map((p) => <option key={p.email} value={p.email}>{p.name}</option>)}</datalist>;

/** A filter you can type into: a name or an address narrows it, arrows and Enter pick. */
export function FromFilter({ value, pick, people }: { value: string; pick: (email: string) => void; people: () => Person[] }) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [at, setAt] = useState(0);
  // Gathered only when the list is opened.
  const all = useMemo(() => (open || value ? people() : []), [open, value, people]);
  const needle = plain(typed);
  const found = all.filter((p) => plain(`${p.name} ${p.email}`).includes(needle)).slice(0, 50);
  const options = typed ? found : [{ name: "Anyone", email: "" }, ...found];
  const choose = (email: string) => { pick(email); setOpen(false); };
  const chosen = all.find((p) => p.email === value)?.name ?? value;
  return (
    <span className="from-filter" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}>
      <button type="button" className="pill" data-on={!!value} aria-haspopup="listbox" aria-expanded={open} onClick={() => { setOpen(!open); setTyped(""); setAt(0); }}>{value ? `From ${chosen}` : "From anyone"}</button>
      {open && (
        <span className="from-list">
          <input autoFocus aria-label="Sender name" placeholder="Type a name" spellCheck={false} autoCorrect="off" value={typed} onChange={(e) => { setTyped(e.target.value); setAt(0); }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setAt(Math.max(0, Math.min(options.length - 1, at + (e.key === "ArrowDown" ? 1 : -1)))); }
              else if (e.key === "Enter" && options[at]) { e.preventDefault(); choose(options[at].email); }
              else if (e.key === "Escape") setOpen(false);
              else return;
              e.stopPropagation();
            }} />
          <span role="listbox" aria-label="Senders">
            {options.map((p, i) => <button type="button" role="option" key={p.email || "anyone"} aria-selected={i === at} ref={i === at ? (el) => el?.scrollIntoView({ block: "nearest" }) : undefined}
              onMouseDown={(e) => e.preventDefault()} onClick={() => choose(p.email)}><b>{p.name}</b><small>{p.email}</small></button>)}
            {!options.length && <small className="none">Nobody by that name.</small>}
          </span>
        </span>
      )}
    </span>
  );
}
/** Lower case, without accents, so "tomas" finds Tomás. */
const plain = (text: string) => text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
