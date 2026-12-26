import { confirm } from "./confirm";
import { LIVE } from "./account";
import { AlertCircleIcon, Archive02Icon, ArrowDown01Icon, ArrowRight01Icon, Clock01Icon, Delete02Icon, File01Icon, Flag02Icon, Folder01Icon, MailReply01Icon, InboxIcon, MailSend01Icon, MoreHorizontalIcon, PlusSignIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useState } from "react";
import { Menu, type Item } from "./Menu";
import { addFolder, nameOf, place, removeFolder, removeSection, VIRTUAL, type Tree } from "./folders";

const ICONS: Record<string, typeof InboxIcon> = { inbox: InboxIcon, flagged: Flag02Icon, snoozed: Clock01Icon, later: MailReply01Icon, drafts: File01Icon, sent: MailSend01Icon, archive: Archive02Icon, junk: AlertCircleIcon, deleted: Delete02Icon };

interface Props {
  account: string; note: string; openAccount: () => void;
  tree: Tree; setTree: (t: Tree) => void; counts: Record<string, number>; current: string;
  go: (id: string) => void; drop: (folder: string) => void; emptyFolder: (id: string) => void;
  calendar?: React.ReactNode;
}
/** What the name box at the bottom of a menu is for. */
type Naming = { kind: "section" } | { kind: "folder"; section: string } | { kind: "rename"; id: string; folder: boolean };

export function Sidebar({ tree, setTree, counts, current, go, drop, emptyFolder, calendar, account, note, openAccount }: Props) {
  const [naming, setNaming] = useState<Naming | null>(null);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const openMenu = (id: string) => (e: React.MouseEvent) => { e.preventDefault(); e.stopPropagation(); setMenu({ id, x: e.clientX, y: e.clientY }); };
  const [over, setOver] = useState<string | null>(null);
  const custom = (id: string) => tree.custom.some((f) => f.id === id);

  const finish = (raw: string) => {
    const name = raw.trim().slice(0, 40);
    if (name && naming) {
      const id = `f${Date.now().toString(36)}`;
      if (naming.kind === "section") setTree({ ...tree, sections: [...tree.sections, { id, name, folders: [] }] });
      else if (naming.kind === "folder") setTree(addFolder(tree, naming.section, id, name));
      else if (naming.folder) setTree({ ...tree, custom: tree.custom.map((f) => (f.id === naming.id ? { ...f, name } : f)) });
      else setTree({ ...tree, sections: tree.sections.map((s) => (s.id === naming.id ? { ...s, name } : s)) });
    }
    setNaming(null);
  };
  const box = (value = "") => (
    <input className="naming" autoFocus defaultValue={value} placeholder="Name" aria-label="Name"
      onBlur={(e) => finish(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") { e.currentTarget.value = ""; e.currentTarget.blur(); } }} />
  );
  const items = (): Item[] => {
    const id = menu!.id, section = tree.sections.find((s) => s.id === id);
    if (section) return [
      ...(!LIVE ? [{ label: "New folder", run: () => setNaming({ kind: "folder", section: id }) }] : []),
      { label: "Rename section", run: () => setNaming({ kind: "rename", id, folder: false }) },
      { label: "Remove section, keep folders", run: () => setTree(removeSection(tree, id)) },
    ];
    const from = tree.sections.find((s) => s.folders.includes(id));
    return [
      { label: "Open", run: () => go(id) },
      ...tree.sections.filter((x) => x.id !== from?.id).map((x, i) => ({ label: `Move to ${x.name}`, line: !i, run: () => setTree(place(tree, id, x.id)) })),
      ...(custom(id) && !LIVE ? [{ label: "Rename folder", line: true, run: () => setNaming({ kind: "rename", id, folder: true }) }, { label: "Delete, mail goes to Archive", danger: true, run: () => void confirm({ title: `Delete the folder “${nameOf(tree, id)}”?`, body: "Its mail goes to Archive.", action: "Delete", final: true }).then((yes) => { if (yes) { emptyFolder(id); setTree(removeFolder(tree, id)); } }) }] : []),
    ];
  };

  return (
    <nav className="side panel-island" data-tauri-drag-region>
      <div className="who-am-i"><b>{calendar ? "Calendar" : "Perch"}</b><small>{account || "Sample mailbox"}</small></div>
      {calendar}
      {!calendar && <div className="sections">
        {tree.sections.map((s) => (
          <section key={s.id}>
            <header className="head" onContextMenu={openMenu(s.id)}>
              {naming?.kind === "rename" && naming.id === s.id ? box(s.name) : (
                <button aria-expanded={!s.closed} onClick={() => setTree({ ...tree, sections: tree.sections.map((x) => (x.id === s.id ? { ...x, closed: !x.closed } : x)) })}>
                  <HugeiconsIcon icon={s.closed ? ArrowRight01Icon : ArrowDown01Icon} size={12} /> {s.name}
                </button>
              )}
              <button className="more" aria-label={`${s.name} options`} onClick={openMenu(s.id)}><HugeiconsIcon icon={MoreHorizontalIcon} size={14} /></button>
            </header>
            {!s.closed && s.folders.map((id) => (
              <div key={id}>
                <div className={over === id ? "folder over" : "folder"} onContextMenu={openMenu(id)}
                  onDragOver={(e) => { if (!VIRTUAL.includes(id)) { e.preventDefault(); setOver(id); } }} onDragLeave={() => setOver(null)}
                  onDrop={(e) => { e.preventDefault(); setOver(null); drop(id); }}>
                  {naming?.kind === "rename" && naming.id === id ? box(nameOf(tree, id)) : (
                    <button className="nav" aria-current={current === id} onClick={() => go(id)}><span><HugeiconsIcon icon={ICONS[id] ?? Folder01Icon} size={15} /> {nameOf(tree, id)}</span><small>{counts[id] || ""}</small></button>
                  )}
                  <button className="more" aria-label={`${nameOf(tree, id)} options`} onClick={openMenu(id)}><HugeiconsIcon icon={MoreHorizontalIcon} size={14} /></button>
                </div>
              </div>
            ))}
            {naming?.kind === "folder" && naming.section === s.id && box()}
          </section>
        ))}
        {naming?.kind === "section" ? box() : <button className="nav quiet" onClick={() => setNaming({ kind: "section" })}><span><HugeiconsIcon icon={PlusSignIcon} size={13} /> New section</span></button>}
      </div>}
      {calendar && <span className="grow" />}
      {menu && <Menu items={items()} x={menu.x} y={menu.y} close={() => setMenu(null)} />}
      <button className="note" onClick={openAccount}>{note}</button>
    </nav>
  );
}
