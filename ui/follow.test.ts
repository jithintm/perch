import { expect, test } from "vitest";
import { sift, type Follow } from "./follow";
import type { Mail } from "./mail";

const mail = (email: string, at: number) => ({ email, at, folder: "inbox" }) as Mail;
const follow: Follow = { key: "c", subject: "S", since: 10, due: 20 };
test("a reminder fires only when nobody else has answered", () => {
  expect(sift([follow], 25, () => [mail("me", 15)], "me").due).toHaveLength(1);
  expect(sift([follow], 25, () => [mail("them", 15)], "me").due).toHaveLength(0);
  expect(sift([follow], 25, () => [mail("them", 5)], "me").due).toHaveLength(1);
  expect(sift([follow], 15, () => [], "me")).toEqual({ due: [], left: [follow] });
});
