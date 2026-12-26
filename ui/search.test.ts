import { expect, test } from "vitest";
import { sample, type Full } from "./mail";
import { add, buildIndex, drop, quality, search } from "./search";

const mails = sample(50_000), index = buildIndex(mails);
const mail = (id: number, patch: Partial<Full>): Full => ({ ...mails[9], id, from: "", email: "", to: [], subject: "", text: "", files: [], at: id, ...patch });

test("forgives a typo, a swap, an accent and a partial name", () => {
  expect(quality("budegt", "budget")).toBeGreaterThan(0);
  expect(quality("kubernets", "kubernetes")).toBeGreaterThan(0);
  expect(quality("kuberet", "kubernetes")).toBeGreaterThan(0);
  expect(quality("cat", "car")).toBe(0);
  expect(mails[search(index, "tomas")![0]].from).toBe("Tomás García");
  expect(search(index, "pri budgt")!.length).toBeGreaterThan(0);
});

test("an exact word in the body beats a look-alike sender", () => {
  const small = buildIndex([mail(2, { from: "Marta" }), mail(1, { text: "ask maria" })]);
  expect(search(small, "maria", 2)).toEqual([1, 2]);
});

test("follows edits and deletions", () => {
  const small = buildIndex([mail(1, { text: "alpha" })]);
  add(small, [mail(1, { text: "bravo" })]);
  expect(search(small, "alpha")).toEqual([]);
  expect(search(small, "bravo")).toEqual([1]);
  drop(small, [1]);
  expect(search(small, "bravo")).toEqual([]);
});

test("is measured with a large vocabulary", () => {
  for (const count of [12_000, 50_000]) {
    const big = mails.slice(0, count).map((m) => ({ ...m, text: `${m.text} ref${m.id.toString(36)}x id${(m.id * 7919).toString(36)}` }));
    let start = performance.now();
    const large = buildIndex(big);
    console.log(`${count} mails, ${large.words.size} words, index in ${(performance.now() - start).toFixed(0)} ms`);
    for (const q of ["budget", "arjun invoce", "kuberet"]) {
      start = performance.now();
      search(large, q);
      console.log(`  ${q}: ${(performance.now() - start).toFixed(1)} ms`);
    }
  }
});
