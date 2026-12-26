import { expect, test } from "vitest";
import { clash, dayKey, expand, store, without, type Meeting } from "./repeat";

const at = (y: number, m: number, d: number, h = 9) => new Date(y, m - 1, d, h).getTime();
const series = (patch: Partial<Meeting> = {}): Meeting => ({ id: "a", title: "A", start: at(2026, 1, 31), end: at(2026, 1, 31, 10), where: "", recurrence: { every: "monthly", interval: 1 }, ...patch });
const days = (list: Meeting[]) => list.map((e) => dayKey(e.start));

test("a monthly series on the 31st uses the last day of shorter months", () => {
  expect(days(expand([series()], at(2026, 1, 1), at(2026, 5, 1)))).toEqual(["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30"]);
});
test("the wall clock time holds across a clock change, and the end date is included", () => {
  const list = expand([series({ start: at(2026, 3, 1), end: at(2026, 3, 1, 10), recurrence: { every: "weekly", interval: 1, until: "2026-04-05" } })], at(2026, 1, 1), at(2027, 1, 1));
  expect(list.length).toBe(6);
  expect(list.every((e) => new Date(e.start).getHours() === 9)).toBe(true);
});
test("weekdays skip the weekend", () => {
  expect(days(expand([series({ start: at(2026, 12, 25), end: at(2026, 12, 25, 10), recurrence: { every: "weekdays", interval: 1 } })], at(2026, 12, 25, 0), at(2026, 12, 30, 0)))).toEqual(["2026-12-25", "2026-12-28", "2026-12-29"]);
});
test("one date can be changed or removed without touching the rest", () => {
  const own = [series()];
  const moved = store(own, { ...series(), id: "b", recurrence: undefined, seriesId: "a", start: at(2026, 3, 2), end: at(2026, 3, 2, 10) }, "a@2026-02-28");
  expect(days(expand(moved, at(2026, 1, 1), at(2026, 4, 1))).sort()).toEqual(["2026-01-31", "2026-03-02", "2026-03-31"]);
  expect(without(moved, "a")).toEqual([]);
  expect(days(expand(without(own, "a@2026-01-31"), at(2026, 1, 1), at(2026, 3, 1)))).toEqual(["2026-02-28"]);
});
test("a series does not clash with itself, and free time never clashes", () => {
  const all = expand([series()], at(2026, 1, 1), at(2026, 3, 1));
  expect(clash(all, all[0], "a")).toBeUndefined();
  expect(clash(all, all[0], "z")?.title).toBe("A");
  expect(clash([{ ...all[0], showAs: "free" }], all[0], "z")).toBeUndefined();
});
