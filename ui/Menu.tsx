import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export interface Item { label: string; run?: () => void; children?: Item[]; danger?: boolean; on?: boolean; line?: boolean }

/** A menu at a point. A list inside a list replaces it, with a way back. While open it has the keyboard. */
export function Menu({ items, x, y, close }: { items: Item[]; x: number; y: number; close: () => void }) {
  const [inside, setInside] = useState<Item | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState({ left: x, top: y });
  const list = inside?.children ?? items;
  useLayoutEffect(() => {
    const r = box.current!.getBoundingClientRect();
    setAt({ left: Math.max(8, Math.min(x, innerWidth - r.width - 8)), top: Math.max(8, Math.min(y, innerHeight - r.height - 8)) });
    const chosen = box.current!.querySelector<HTMLButtonElement>("[data-on]") ?? box.current!.querySelector("button");
    chosen?.focus();
    chosen?.scrollIntoView({ block: "nearest" });
  }, [x, y, inside]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      e.stopImmediatePropagation();
      const all = [...box.current!.querySelectorAll("button")], i = all.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === "Escape") { e.preventDefault(); inside ? setInside(null) : close(); }
      else if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); all[(i + (e.key === "ArrowDown" ? 1 : all.length - 1)) % all.length]?.focus(); }
    };
    addEventListener("keydown", onKey, true);
    addEventListener("resize", close);
    return () => { removeEventListener("keydown", onKey, true); removeEventListener("resize", close); };
  });
  return createPortal(
    <div className="popup-cover" onMouseDown={(e) => e.target === e.currentTarget && close()} onContextMenu={(e) => { e.preventDefault(); close(); }}>
      <div className="popup" role="menu" ref={box} style={at}>
        {inside && <button type="button" className="popup-back" onClick={() => setInside(null)}>‹ {inside.label}</button>}
        {list.map((item, i) => (
          <button type="button" data-on={item.on || undefined} key={`${i} ${item.label}`} role="menuitem" className={`${item.danger ? "danger" : ""}${item.line ? " line-above" : ""}`} onClick={() => { if (item.children) return setInside(item); close(); item.run?.(); }}>
            <span>{item.label}</span>{item.children ? <i>›</i> : item.on ? <i>✓</i> : null}
          </button>
        ))}
      </div>
    </div>, document.body);
}

/** A button that drops a menu under itself. */
export function MenuButton({ label, items, className, title, children }: { label: string; items: () => Item[]; className: string; title?: string; children: React.ReactNode }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  return (
    <>
      <button type="button" className={className} aria-label={label} title={title ?? label} aria-haspopup="menu" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAt({ x: r.left, y: r.bottom + 4 }); }}>{children}</button>
      {at && <Menu items={items()} x={at.x} y={at.y} close={() => setAt(null)} />}
    </>
  );
}
