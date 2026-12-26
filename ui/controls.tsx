import { Children, isValidElement, useEffect, useState, type ReactNode } from "react";
import { Menu, type Item } from "./Menu";
import { MiniMonth } from "./Calendar";
import { dayKey } from "./repeat";

type Picked = { target: { value: string } };
interface SelectProps { value: string | number; onChange: (e: Picked) => void; children: ReactNode; className?: string; disabled?: boolean; "aria-label"?: string; "data-on"?: boolean; action?: boolean }

const textOf = (node: ReactNode): string => Children.toArray(node).map((c) => (isValidElement<{ children?: ReactNode }>(c) ? textOf(c.props.children) : String(c))).join("");
/** The <option> and <optgroup> children of a plain select, as a flat list. */
function options(node: ReactNode, out: { value: string; label: string; line: boolean }[] = [], line = { next: false }) {
  Children.forEach(node, (child) => {
    if (!isValidElement<{ value?: string | number; children?: ReactNode }>(child)) return;
    if (child.type === "option") { out.push({ value: String(child.props.value ?? textOf(child.props.children)), label: textOf(child.props.children), line: line.next }); line.next = false; }
    else { line.next = out.length > 0; options(child.props.children, out, line); }
  });
  return out;
}
/** A select drawn by the app, taking the same children as the native one. `action` is for a list of things to do:
    its empty option names the button and is not offered. */
export function Select({ value, onChange, children, className = "select", disabled, action, ...rest }: SelectProps) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const list = options(children), now = list.find((o) => o.value === String(value));
  const items = (): Item[] => list.filter((o) => !(action && o.value === "")).map((o) => ({ label: o.label, line: o.line, on: !action && o.value === String(value), run: () => onChange({ target: { value: o.value } }) }));
  return (
    <>
      <button type="button" className={className} disabled={disabled} aria-haspopup="menu" aria-label={rest["aria-label"]} data-on={rest["data-on"]} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAt({ x: r.left, y: r.bottom + 4 }); }}>
        <span>{now?.label ?? list[0]?.label}</span><i aria-hidden="true">▾</i>
      </button>
      {at && <Menu items={items()} x={at.x} y={at.y} close={() => setAt(null)} />}
    </>
  );
}

const shownDate = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
const shownTime = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
/** A date as a button that opens the small month. */
export function DateField({ value, onChange, label, min }: { value: string; onChange: (value: string) => void; label: string; min?: string }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  // Escape closes the picker only, not the form it sits in.
  useEffect(() => {
    if (!at) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); setAt(null); } };
    addEventListener("keydown", onKey, true);
    return () => removeEventListener("keydown", onKey, true);
  }, [at]);
  const time = value ? new Date(`${value}T00:00`).getTime() : NaN, today = new Date().setHours(0, 0, 0, 0);
  return (
    <>
      <button type="button" className="select date" aria-label={label} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAt({ x: Math.min(r.left, innerWidth - 248), y: Math.min(r.bottom + 4, innerHeight - 270) }); }}>
        <span>{Number.isNaN(time) ? label : shownDate.format(time)}</span><i aria-hidden="true">▾</i>
      </button>
      {at && (
        <div className="popup-cover" onMouseDown={(e) => e.target === e.currentTarget && setAt(null)}>
          <div className="popup month-pop" style={{ left: at.x, top: at.y }}>
            <MiniMonth day={Number.isNaN(time) ? today : time} weekStart={1} list={[]} pick={(day) => { const picked = dayKey(day); if (!min || picked >= min) onChange(picked); setAt(null); }} />
          </div>
        </div>
      )}
    </>
  );
}
/** A time of day, in quarter hours. One that falls between them is kept and listed. */
export function TimeField({ value, onChange, label }: { value: string; onChange: (value: string) => void; label: string }) {
  const two = (n: number) => String(n).padStart(2, "0");
  const all = [...new Set([...Array.from({ length: 96 }, (_, i) => `${two(Math.floor(i / 4))}:${two((i % 4) * 15)}`), value])].filter(Boolean).sort();
  return <Select className="select time" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>{all.map((t) => <option key={t} value={t}>{shownTime.format(new Date(`2000-01-01T${t}`))}</option>)}</Select>;
}
