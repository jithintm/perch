export interface Named { id: string; name: string }
export interface Section extends Named { folders: string[]; closed?: boolean }
export interface Tree { sections: Section[]; custom: Named[] }

export const SYSTEM: Named[] = [
  { id: "inbox", name: "Inbox" }, { id: "flagged", name: "Flagged" }, { id: "snoozed", name: "Snoozed" }, { id: "later", name: "Reply later" }, { id: "drafts", name: "Drafts" },
  { id: "sent", name: "Sent" }, { id: "archive", name: "Archive" }, { id: "junk", name: "Junk" }, { id: "deleted", name: "Deleted" },
];
/** Views worked out from mail, not places mail can be moved to. */
export const VIRTUAL = ["flagged", "snoozed", "later", "drafts"];

export const START: Tree = {
  custom: [{ id: "releases", name: "Releases" }, { id: "finance", name: "Finance" }],
  sections: [
    { id: "favorites", name: "Favorites", folders: ["inbox", "flagged", "later"] },
    { id: "mail", name: "Mail", folders: ["snoozed", "drafts", "sent", "archive", "junk", "deleted"] },
    { id: "work", name: "Work", folders: ["releases", "finance"] },
  ],
};

/** A connected account starts with the folders Outlook has for everyone, and none of the sample ones. */
export const PLAIN: Tree = { custom: [], sections: START.sections.filter((s) => s.id !== "work") };

/** A tree saved before a built-in view existed gets it, once, beside the flagged mail. */
export function withView(tree: Tree, view: string): Tree {
  if (!tree.sections.length || tree.sections.some((s) => s.folders.includes(view))) return tree;
  const home = tree.sections.find((s) => s.folders.includes("flagged")) ?? tree.sections[0];
  return place(tree, view, home.id);
}

export const nameOf = (tree: Tree, id: string) => [...SYSTEM, ...tree.custom].find((f) => f.id === id)?.name ?? id;
const without = (sections: Section[], id: string) => sections.map((s) => ({ ...s, folders: s.folders.filter((f) => f !== id) }));

/** A folder lives in exactly one section, so moving it takes it out of the others. */
export const place = (tree: Tree, folder: string, section: string): Tree => ({
  ...tree, sections: without(tree.sections, folder).map((s) => (s.id === section ? { ...s, folders: [...s.folders, folder] } : s)),
});
export const addFolder = (tree: Tree, section: string, id: string, name: string): Tree => place({ ...tree, custom: [...tree.custom, { id, name }] }, id, section);
export const removeFolder = (tree: Tree, id: string): Tree => ({ custom: tree.custom.filter((f) => f.id !== id), sections: without(tree.sections, id) });
/** A removed section hands its folders to another, so none is lost. */
export function removeSection(tree: Tree, id: string): Tree {
  const gone = tree.sections.find((s) => s.id === id), rest = tree.sections.filter((s) => s.id !== id);
  if (!gone || !rest.length) return tree;
  const home = rest.find((s) => s.id === "mail") ?? rest[0];
  return { ...tree, sections: rest.map((s) => (s === home ? { ...s, folders: [...s.folders, ...gone.folders] } : s)) };
}
