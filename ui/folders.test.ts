import { expect, test } from "vitest";
import { addFolder, place, removeFolder, removeSection, START } from "./folders";

const all = (t: typeof START) => t.sections.flatMap((s) => s.folders);

test("a folder is in one section at a time and survives its section", () => {
  const moved = place(START, "inbox", "work");
  expect(all(moved).filter((f) => f === "inbox")).toHaveLength(1);
  const gone = removeSection(moved, "work");
  expect(all(gone).sort()).toEqual(all(START).sort());
  const added = addFolder(START, "work", "x", "Hiring");
  expect(added.sections.find((s) => s.id === "work")!.folders).toContain("x");
  expect(all(removeFolder(added, "x"))).not.toContain("x");
});
