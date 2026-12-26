// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { codeIn, linkIn, mayHold, sameSite } from "./codes";

describe("sign-in codes", () => {
  it("are found before or after the word", () => {
    expect(codeIn("Your verification code", "Your code is 482913. It expires in 10 minutes.")).toBe("482913");
    expect(codeIn("482 913 is your login code", "")).toBe("482913");
    expect(codeIn("Sign in", "Use the one-time password 0042 to continue")).toBe("0042");
    expect(codeIn("Security code", "Enter this code: A7K29Q")).toBe("A7K29Q");
  });
  it("are not made of other numbers", () => {
    for (const [subject, text] of [
      ["Offsite 2027", "Send the code of conduct by 2027."],
      ["Your order #482913", "Use promo code 482913 at checkout."],
      ["Invoice", "Invoice 4471 approval, source code attached"],
      ["Call us", "For your PIN call 98765 43210."],
      ["Sale", "Use discount code SAVE2026 today"],
      ["Payment", "Your PIN was changed. Rs 45000 debited."],
      ["Build failed", "error code 500123 returned"],
      ["Meeting", "Room 4021 at 14:30"],
    ]) expect(codeIn(subject, text), text).toBeUndefined();
  });
  it("say which mails are worth reading whole", () => {
    expect(mayHold("Sign in to Acme", "")).toBe(true);
    expect(mayHold("Lunch on Friday", "See you there")).toBe(false);
  });
});

describe("sign-in links", () => {
  const mail = (href: string, words = "Sign in") => `<p>Click to sign in.</p><a href="https://acme.com/help">Help</a><a href="${href}">${words}</a>`;
  it("takes the button that signs in", () => {
    expect(linkIn("Sign in to Acme", mail("https://app.acme.com/magic?t=1"))).toEqual({ url: "https://app.acme.com/magic?t=1", host: "app.acme.com" });
  });
  it("leaves alone what is not a safe web link", () => {
    expect(linkIn("Sign in", mail("http://acme.com/x"))).toBeUndefined();
    expect(linkIn("Sign in", mail("javascript:alert(1)"))).toBeUndefined();
    expect(linkIn("Sign in", mail("https://bank.com@evil.test/x"))).toBeUndefined();
    expect(linkIn("Weekly news", `<a href="https://acme.com">Sign up for more</a>`)).toBeUndefined();
  });
  it("compares the link with the sender", () => {
    expect(sameSite("app.acme.com", "no-reply@acme.com")).toBe(true);
    expect(sameSite("acme.com.evil.test", "no-reply@acme.com")).toBe(false);
    expect(sameSite("a.shop.co.in", "x@other.co.in")).toBe(false);
  });
});
