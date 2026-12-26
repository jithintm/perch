import { expect, test } from "vitest";
import { conversations, participants } from "./focus";
import { ME, sample } from "./mail";
import { talks } from "./talks";

const all = talks(Date.parse("2026-12-25T12:00:00Z"));
const thread = (subject: string) => all.filter((m) => m.subject.endsWith(subject));
const depth = (html: string) => html.split("<blockquote>").length - 1;

test("each conversation has several people and each reply quotes all before it", () => {
  for (const subject of ["Payments API cut-over plan", "On-call rota for January", "Monitoring quote"]) {
    const mails = thread(subject);
    expect(new Set(mails.map((m) => m.email)).size).toBeGreaterThan(2);
    expect(mails.map((m) => depth(m.html!))).toEqual(mails.map((_, i) => i));
    expect(new Set(mails.map((m) => m.thread)).size).toBe(1);
  }
});
test("ids and threads do not collide with the bulk sample mail", () => {
  const bulk = sample(12_000);
  const ids = new Set(bulk.map((m) => m.id)), threads = new Set(bulk.map((m) => m.thread));
  expect(all.some((m) => ids.has(m.id) || threads.has(m.thread))).toBe(false);
});
test("a conversation groups into one row that names who took part, oldest first", () => {
  const rows = conversations(all.filter((m) => m.folder === "inbox").sort((a, b) => b.at - a.at));
  expect(rows.map((r) => r.length)).toEqual([4, 4, 3]);
  expect(participants(thread("Payments API cut-over plan"), ME)).toBe("Priya, Daniel, You +2");
  expect(participants(thread("Monitoring quote").slice(0, 2), ME)).toBe("Vendor, You");
  expect(participants([all[0]], ME)).toBe("Priya Nair");
});
