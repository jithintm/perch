import { describe, expect, it } from "vitest";
import { feed, meant, still } from "./swipe";

const run = (steps: [number, number][], from = 1000) => steps.reduce((s, [dx, dy], i) => feed(s, dx, dy, from + i * 16), still());

describe("swiping a row", () => {
  it("archives to the right and deletes to the left", () => {
    expect(meant(run(Array(8).fill([-20, 1])))).toBe("archive");
    expect(meant(run(Array(8).fill([20, 1])))).toBe("deleted");
  });
  it("does nothing for a short push, or once brought back", () => {
    expect(meant(run([[-20, 0], [-20, 0]]))).toBeUndefined();
    expect(meant(run([...Array(8).fill([-20, 0]), ...Array(6).fill([20, 0])]))).toBeUndefined();
  });
  it("leaves a scroll a scroll, even if it drifts sideways later", () => {
    expect(meant(run([[1, 30], ...Array(8).fill([-40, 2])]))).toBeUndefined();
  });
  it("starts again after a rest", () => {
    const first = run(Array(4).fill([-20, 0]));
    expect(feed(first, -20, 0, first.last + 500).offset).toBe(20);
  });
});
