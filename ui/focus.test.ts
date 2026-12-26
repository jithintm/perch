import { expect, test } from "vitest";
import { conversations, isOther } from "./focus";
import { sample } from "./mail";

const mails = sample(200);

test("sorts automated mail into Other, and a choice by the user wins", () => {
  const news = mails.find((m) => m.email.startsWith("news@"))!, person = mails.find((m) => m.from === "Mei Tanaka")!;
  expect(isOther(news, {})).toBe(true);
  expect(isOther(person, {})).toBe(false);
  expect(isOther(news, { [news.email]: "focused" })).toBe(false);
});

test("groups a conversation once and keeps pinned ones on top", () => {
  const groups = conversations(mails);
  expect(groups.flat()).toHaveLength(mails.length);
  expect(new Set(groups.map((g) => g[0].thread)).size).toBe(groups.length);
  const last = groups[groups.length - 1][0];
  expect(conversations(mails.map((m) => (m.id === last.id ? { ...m, pinned: true } : m)))[0][0].thread).toBe(last.thread);
});
