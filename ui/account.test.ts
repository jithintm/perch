import { expect, test } from "vitest";
import { attachedProblem, mapper, merge, restId, webId } from "./account";
import { asOffered, blank, reply } from "./draft";
import { talks } from "./talks";
import { changedFields, meetingLink, ruleFields } from "./account";
import { matches, newRule } from "./rules";

const from = { EmailAddress: { Name: "A Person", Address: "A@Example.org" } };
test("the same mail and conversation keep their numbers across two fetches", () => {
  const ids = mapper();
  const first = ids.mail({ Id: "m1", ConversationId: "c1", From: from, IsRead: false }, "inbox");
  const second = ids.mail({ Id: "m2", ConversationId: "c1" }, "sent");
  const again = ids.mail({ Id: "m1", ConversationId: "c1", IsRead: true }, "inbox");
  expect(again.id).toBe(first.id);
  expect(second.id).not.toBe(first.id);
  expect(second.thread).toBe(first.thread);
  expect([first.unread, again.unread, first.email]).toEqual([true, false, "a@example.org"]);
  expect(ids.remote(first.id)).toBe("m1");
});
test("a mail with nothing filled in still shows", () => {
  const m = mapper().mail({ Id: "x" }, "drafts");
  expect([m.from, m.subject, m.to, m.at]).toEqual(["(no sender)", "(no subject)", [], 0]);
});
test("a mail moved away elsewhere leaves the inbox at the next check", () => {
  const ids = mapper();
  const at = (Id: string, day: number) => ids.mail({ Id, ReceivedDateTime: `2026-01-0${day}T00:00:00Z` }, "inbox");
  const old = [at("c", 3), at("b", 2), at("a", 1)];
  expect(merge(old, [at("d", 4), at("b", 2)], true).map((m) => ids.remote(m.id))).toEqual(["d", "b", "a"]);
  expect(merge(old, [at("d", 4)]).length).toBe(4);
});
test("an id survives the trip to the web endpoint and back", () => {
  expect(webId("AA-b_c=")).toBe("AA/b+c=");
  expect(restId(webId("AA-b_c="))).toBe("AA-b_c=");
});
test("mail never leaves without a file the writer can see on it", () => {
  const d = { ...blank(1), files: ["a.txt"] };
  expect(attachedProblem(d, new Set(["a.txt"]))).toBeUndefined();
  expect(attachedProblem(d, new Set())).toContain("a.txt");
  expect(attachedProblem({ ...d, files: ["Attachment"] }, new Set())).toContain("Attachment");
  const forward = { ...d, files: ["Attachment"], source: { id: 2, how: "forward" as const, files: ["Attachment"] } };
  expect(attachedProblem(forward, new Set())).toBeUndefined();
  expect(attachedProblem({ ...forward, files: [] }, new Set())).toContain("forward");
});
test("a kept reply finds its original after the numbers change, and one cut off mid-send is not sent again", () => {
  const before = mapper();
  before.mail({ Id: "other" }, "inbox");
  const original = before.mail({ Id: "wanted" }, "inbox");
  const packed = before.pack({ ...blank(99), sendAt: 5, sending: true, source: { id: original.id, how: "forward", files: [] } });
  const after = mapper();
  const back = after.unpack(packed);
  expect(after.remote(back.source!.id)).toBe("wanted");
  expect([back.id, back.sendAt]).toEqual([99, undefined]);
  expect(after.unpack({ ...blank(1), source: { id: 7, how: "reply", files: [] } }).source!.id).toBe(-1);
});
test("a reply with a recipient taken off is not sent through the original", () => {
  const d = reply(talks(0).find((m) => m.from === "Arjun Menon")!, "all", 1);
  expect(asOffered(d)).toBe(true);
  expect(asOffered({ ...d, cc: d.cc.split(", ").slice(1).join(", ") })).toBe(false);
});
test("a rule is given to Outlook in its own words, and never half of one", () => {
  const rule = newRule({ name: "r", when: { senderContains: "a@b.test, c" }, then: { moveToFolder: "archive", markAsRead: true } });
  expect(ruleFields(rule, 1, () => "F1")).toMatchObject({ Conditions: { SenderContains: ["a@b.test", "c"] }, Actions: { MoveToFolder: "F1", MarkAsRead: true } });
  expect(ruleFields(rule, 1, () => undefined)).toBeNull();
  expect(ruleFields(newRule({ then: { delete: true } }), 1)).toBeNull();
  expect(meetingLink("Join https://meet.google.com/abc-defg now")).toBe("https://meet.google.com/abc-defg");
  expect(meetingLink("https://example.com/x")).toBeUndefined();
});
test("editing an event sends only what was changed", () => {
  const before = { id: "e", title: "A", start: 1e12, end: 1e12 + 36e5, where: "Room", attendees: ["a@x.test"], category: "Work", showAs: "busy" as const };
  expect(changedFields(before, { ...before, title: "B" })).toEqual({ Subject: "B" });
  expect(changedFields(before, before)).toEqual({});
  // Teams is asked for without naming a provider, and its description is never written over.
  expect(changedFields(before, { ...before, online: true })).toEqual({ IsOnlineMeeting: true });
  expect(changedFields({ ...before, online: true, notes: "Join here" }, { ...before, online: true, notes: "typed over" })).toEqual({});
  expect(changedFields({ ...before, notes: "old" }, before)).toEqual({ Body: { ContentType: "Text", Content: "" } });
});
test("a rule for one address leaves a longer one alone", () => {
  const rule = newRule({ name: "r", when: { senderIs: "ann@x.test" }, then: { delete: true } });
  expect(ruleFields(rule, 1)).toMatchObject({ Conditions: { FromAddresses: [{ EmailAddress: { Address: "ann@x.test" } }] } });
  expect(matches(rule, { email: "joann@x.test", from: "J", to: [], cc: [], subject: "", files: [] } as never, "", "me")).toBe(false);
});
