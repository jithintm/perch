import { expect, test } from "vitest";
import { blank, checks, fromMail, reply, signed, textOf, toMail } from "./draft";
import { ME } from "./mail";
import { talks } from "./talks";

test("nothing is lost when a draft is closed and opened again", () => {
  const d = { ...blank(1), to: "a@example.com", cc: "b@example.com", bcc: "c@out.test", subject: "S", text: "hi", html: "<b>hi</b>", files: ["x.pdf"], importance: "low" as const, receipt: true, sendAt: 99 };
  expect(fromMail(...toMail(d, "drafts"))).toEqual(d);
});
test("a hidden recipient outside the company still raises the warning", () => {
  expect(checks({ ...blank(1), to: "a@example.com", bcc: "c@out.test", subject: "S" })[0]).toContain("c@out.test");
});
test("the signature goes above the quoted mail", () => {
  expect(signed({ ...blank(1), html: "QUOTE" }, "SIG").html.indexOf("SIG")).toBeLessThan(signed({ ...blank(1), html: "QUOTE" }, "SIG").html.indexOf("QUOTE"));
});
test("a reply to all keeps the thread's nesting and lines", () => {
  const last = talks(0).find((m) => m.from === "Arjun Menon")!;
  const d = reply(last, "all", 1);
  expect(d.html.split("<blockquote>").length - 1).toBe(5);
  expect(d.text).toContain("> Happy to cover. Can you share the rollback flag name?\n> On ");
  expect(d.text.split("\n").length).toBeGreaterThan(10);
  expect([d.to, ...d.cc.split(", ")]).not.toContain(ME);
});
test("plain mail is quoted line by line and never read as formatting", () => {
  const d = reply({ ...talks(0)[0], html: undefined, text: "a <b>\nc & d" }, "reply", 1);
  expect(d.html).toContain("<blockquote>a &lt;b&gt;<br>c &amp; d</blockquote>");
  expect(textOf("a &lt;b&gt;<br>c &amp; d")).toBe("a <b>\nc & d");
});
