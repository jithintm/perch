import { expect, test } from "vitest";
import { arrivals, dueMeetings, type Watch } from "./alerts";
import type { Mail } from "./mail";

const mail = (over: Partial<Mail>): Mail => ({ id: 1, thread: 1, from: "A", email: "a@x", to: [], cc: [], subject: "Hi", preview: "", at: 200, unread: true, flagged: false, important: false, files: [], folder: "inbox", ...over });
const watch = (over: Partial<Watch> = {}): Watch => ({ since: 100, told: new Set(), mode: "all", chosen: [], me: "me@x", ...over });

test("only new, unread inbox mail from someone else is announced, once", () => {
  const w = watch();
  const got = [mail({}), mail({ at: 100 }), mail({ unread: false, at: 201 }), mail({ folder: "junk", at: 202 }), mail({ email: "me@x", at: 203 })];
  expect(arrivals(got, w)).toEqual([got[0]]);
  // A move gives the same mail a new id.
  expect(arrivals([mail({ id: 9 })], w)).toEqual([]);
});

test("chosen people and off", () => {
  expect(arrivals([mail({})], watch({ mode: "chosen" }))).toHaveLength(0);
  expect(arrivals([mail({})], watch({ mode: "chosen", chosen: ["a@x"] }))).toHaveLength(1);
  expect(arrivals([mail({})], watch({ mode: "off" }))).toHaveLength(0);
});

test("a meeting with a link speaks before and again as it starts", () => {
  const start = 10_000_000, event = { id: "e", start, end: start + 1_800_000, reminder: 15, join: "https://x" };
  const done: string[] = [];
  expect(dueMeetings([event], start - 16 * 60_000, done)).toHaveLength(0);
  expect(dueMeetings([event], start - 15 * 60_000, done).map((d) => d.starting)).toEqual([false]);
  expect(dueMeetings([event], start - 5 * 60_000, done)).toHaveLength(0);
  expect(dueMeetings([event], start - 60_000, done).map((d) => d.starting)).toEqual([true]);
  expect(dueMeetings([event], start, done)).toHaveLength(0);
});

test("a meeting set to no reminder stays quiet", () => {
  expect(dueMeetings([{ id: "e", start: 1_000_000, end: 2_000_000, reminder: -1, join: "https://x" }], 1_000_000, [])).toHaveLength(0);
});

test("opened late, or reminding at the start, it speaks once; over, not at all", () => {
  const event = { id: "e", start: 1_000_000, end: 2_000_000, reminder: 0, join: "https://x" };
  const done: string[] = [];
  expect(dueMeetings([event], 1_000_000, done)).toHaveLength(1);
  expect(dueMeetings([event], 1_015_000, done)).toHaveLength(0);
  expect(dueMeetings([event], 3_000_000, [])).toHaveLength(0);
});
