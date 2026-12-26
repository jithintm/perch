import { withLink, newEvent as blankEvent } from "./EventEditor";
import { expect, test } from "vitest";
import { moveStart, newEvent } from "./EventEditor";

const late = newEvent(new Date("2026-12-25T23:30").getTime(), new Date("2026-12-26T00:00").getTime());

test("moving the start keeps the length, across midnight too", () => {
  expect(moveStart(late, late.date, "14:00")).toEqual({ date: "2026-12-25", from: "14:00", endDate: "2026-12-25", to: "14:30" });
  expect(moveStart(late, "2026-12-28", "23:45")).toEqual({ date: "2026-12-28", from: "23:45", endDate: "2026-12-29", to: "00:15" });
});
test("a half-typed date changes nothing else", () => {
  expect(moveStart(late, "", late.from)).toEqual({ date: "", from: late.from, endDate: late.endDate });
});
test("a changed meeting link replaces the old one", () => {
  const was = "https://meet.google.com/old-one", now = "https://meet.google.com/new-one";
  const d = blankEvent(undefined, undefined, { where: was });
  expect(withLink(d, was, now).where).toBe(now);
  expect(withLink(d, was, "").where).toBe("");
  expect(withLink(blankEvent(undefined, undefined, { where: "Room 1", notes: was }), was, now).notes).toBe(now);
});
