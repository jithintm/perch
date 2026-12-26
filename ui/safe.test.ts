// @vitest-environment jsdom
import { expect, test } from "vitest";
import { sample } from "./mail";
import { clean, destination, doubt, warnings } from "./safe";

test("removes anything that runs or phones home", () => {
  const dirty = `<script>x()</script><img src="https://t.example/p.gif" srcset="https://t.example/2 2x" onerror="x()"><img src="/local"><form action="https://evil"><input></form>
    <div style="background:url(https://t.example/a)">a</div><div style="background:u\\72l(https://t.example/b)">b</div><style>p{background:url(https://t.example/c)}</style>
    <svg><image href="https://t.example/d"/></svg><table background="https://t.example/e"><tr><td>ok</td></tr></table><a href="javascript:x()">j</a>`;
  const { html, blocked } = clean(dirty, false);
  expect(html).not.toMatch(/script|onerror|t\.example|<form|<input|javascript:|\/local/i);
  expect(html).toContain("ok");
  expect(blocked).toBeGreaterThan(0);
  expect(clean(`<img src="https://pics.example/a.png">`, true).html).toContain("pics.example");
});

test("shows where a link really goes", () => {
  expect(doubt("https://site.com/a", "www.site.com")).toBeNull();
  expect(doubt("https://examp1e-login.com/reset", "https://login.microsoftonline.com")).toContain("examp1e-login.com");
  expect(doubt("https://kubernetes.io/blog/", "Read the blog")).toBeNull();
  expect(doubt("https://eur01.safelinks.protection.outlook.com/?url=https%3A%2F%2Fevil.test%2F", "bank.com")).toContain("evil.test");
  expect(destination("not a link")).toBeNull();
});

test("flags the sample phishing mail and not a colleague", () => {
  const mails = sample(6);
  expect(warnings(mails[1]).length).toBe(3);
  expect(warnings(mails[3])).toEqual([]);
});
