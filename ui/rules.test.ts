import { expect, test } from "vitest";
import type { Mail } from "./mail";
import { matches, newRule, run } from "./rules";

const mail = (patch: Partial<Mail> = {}): Mail => ({ id: 1, thread: 1, from: "CI Bot", email: "no-reply@x.test", to: ["me@x.test"], cc: [], subject: "Build failed", preview: "p", at: 0, unread: true, flagged: false, important: false, files: [], folder: "inbox", ...patch });
const folders = new Set(["inbox", "archive", "deleted"]);
const go = (rules: ReturnType<typeof newRule>[], m = mail(), body = "") => run(rules, [m], new Map([[m.id, body]]), folders, "me@x.test");

test("every condition must hold, commas mean any, and an exception wins", () => {
  const r = newRule({ when: { senderContains: "jenkins, ci bot", subjectContains: "failed" } });
  expect(matches(r, mail(), "", "me@x.test")).toBe(true);
  expect(matches(r, mail({ subject: "Build succeeded" }), "", "me@x.test")).toBe(false);
  expect(matches({ ...r, except: { subjectContains: "build" } }, mail(), "", "me@x.test")).toBe(false);
  expect(matches(newRule(), mail(), "", "me@x.test")).toBe(false);
});
test("rules run in order until one says stop", () => {
  const read = newRule({ when: { sentToMe: true }, then: { markAsRead: true }, stop: false });
  const file = newRule({ when: { bodyContains: "pipeline" }, then: { moveToFolder: "archive" } });
  const late = newRule({ when: { sentToMe: true }, then: { delete: true } });
  expect(go([read, file, late], mail(), "see the pipeline").after[0]).toMatchObject({ unread: false, folder: "archive" });
  expect(go([file, late], mail(), "nothing").after[0].folder).toBe("deleted");
});
test("a folder that is gone is reported, not used", () => {
  const out = go([newRule({ name: "old", when: { sentToMe: true }, then: { moveToFolder: "gone" } })]);
  expect(out.after).toEqual([]);
  expect(out.missing).toEqual(["old"]);
});
