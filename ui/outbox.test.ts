import { describe, expect, it } from "vitest";
import type { Mail } from "./mail";
import { hold, overlay, retriable, transient } from "./outbox";

const mail = (over: Partial<Mail> = {}): Mail => ({ id: 1, thread: 1, from: "A", email: "a@x.test", to: [], cc: [], subject: "S", preview: "", at: 5, unread: true, flagged: false, important: false, files: [], folder: "inbox", ...over });

describe("changes waiting for a connection", () => {
  it("keeps the first starting point", () => {
    const read = mail({ unread: false });
    const list = hold(hold([], "r", mail(), read), "r", read, { ...read, folder: "archive" });
    expect(list).toHaveLength(1);
    expect([list[0].from.folder, list[0].from.unread, list[0].to.folder, list[0].to.unread]).toEqual(["inbox", true, "archive", false]);
  });
  it("forgets a change that was undone", () => {
    const moved = mail({ folder: "archive" });
    expect(hold(hold([], "r", mail(), moved), "r", moved, mail())).toEqual([]);
  });
  it("ignores what only this Mac knows", () => {
    expect(hold([], "r", mail(), mail({ pinned: true }))).toEqual([]);
  });
  it("lays itself over the server's copy", () => {
    const list = hold([], "r", mail(), mail({ folder: "archive" }));
    expect(overlay([mail()], list, () => "r")[0].folder).toBe("archive");
    expect(overlay([mail()], [{ ...list[0], drop: true }], () => "r")).toEqual([]);
  });
  it("keeps a change while Outlook is busy, and drops one it refuses", () => {
    expect(["429 ApplicationThrottled", "503 ", "ErrorServerBusy", "offline"].map(transient)).toEqual([true, true, true, true]);
    expect(["ErrorAccessDenied", "400 x", "404 "].map(transient)).toEqual([false, false, false]);
  });
  it("retries only what may not have happened", () => {
    expect([retriable("offline"), retriable("lost"), retriable("429 x"), retriable("ErrorItemNotFound")]).toEqual([true, true, false, false]);
  });
});
