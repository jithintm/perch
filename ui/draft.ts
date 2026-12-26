import { ME, previewOf, type Content, type Full, type Mail } from "./mail";
import { external } from "./safe";

export interface Draft {
  id: number; thread: number; to: string; cc: string; bcc: string; subject: string; text: string; html: string; files: string[];
  importance?: "high" | "low"; receipt?: boolean; sendAt?: number;
  /** What this answers or passes on, so a connected account can thread it. */
  source?: { id: number; how: "reply" | "all" | "forward"; files: string[]; to?: string; cc?: string; rid?: string };
  /** A draft begun in Outlook, by the server's name for it. Session numbers do not survive a restart. */
  origin?: string;
  /** Handed to Outlook with no answer back yet. */
  sending?: boolean;
}
export const split = (s: string) => s.split(/[,;]/).map((x) => x.trim()).filter(Boolean);
export const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export const htmlOf = (text: string) => escape(text).replace(/\n/g, "<br>");

export const blank = (id: number): Draft => ({ id, thread: id, to: "", cc: "", bcc: "", subject: "", text: "", html: "", files: [] });
/** Formatted text as plain lines, for the preview, search and the plain half of a sent mail. */
export const textOf = (html: string) => html
  .replace(/<(br|hr)\b[^>]*>|<\/(p|div|li|blockquote|tr|h[1-6])>/gi, "\n").replace(/<[^>]*>/g, "")
  .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&")
  .replace(/\n{3,}/g, "\n\n").trim();

const sentAt = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
/** `m.html` goes into the new mail as it is, so clean it first. `about` is what else is known of it, such as a meeting's time. */
export function reply(m: Full, how: "reply" | "all" | "forward", id: number, about: [string, string][] = []): Draft {
  const mine = (a: string) => a.toLowerCase() === ME.toLowerCase();
  const others = [...m.to, ...m.cc].filter((a) => !mine(a));
  const to = how === "forward" ? [] : mine(m.email) ? m.to : m.replyTo?.length ? m.replyTo : [m.email];
  const prefix = how === "forward" ? "Fw: " : "Re: ";
  const head: [string, string][] = [["From", m.from === m.email ? m.email : `${m.from} <${m.email}>`], ["Sent", sentAt.format(m.at)], ["To", m.to.join(", ")], ...(m.cc.length ? [["Cc", m.cc.join(", ")] as [string, string]] : []), ["Subject", m.subject], ...about];
  // The formatted body is quoted when there is one, so earlier replies keep their own nesting.
  const own = m.html || htmlOf(m.text);
  // A mail with nothing to read, as many meeting requests are, says so instead of ending on its header.
  const quoted = textOf(own) || /<(img|table)\b/i.test(own) ? own : "<i>No message text.</i>";
  const text = `\n\n${head.map(([k, v]) => `${k}: ${v}`).join("\n")}\n\n${textOf(quoted).split("\n").map((l) => `> ${l}`).join("\n")}`;
  const cc = how === "all" ? others.filter((a) => !to.some((t) => t.toLowerCase() === a.toLowerCase())).join(", ") : "";
  return {
    ...blank(id), thread: how === "forward" ? id : m.thread, to: to.join(", "), cc,
    subject: /^(re|fw):/i.test(m.subject) && how !== "forward" ? m.subject : prefix + m.subject, text,
    html: `<br><br><div data-quote><hr>${head.map(([k, v]) => `<b>${k}:</b> ${escape(v)}`).join("<br>")}</div><blockquote>${quoted}</blockquote>`,
    files: how === "forward" ? m.files : [], source: { id: m.id, how, files: m.files, to: to.join(", "), cc },
  };
}
/** The signature goes above anything quoted. */
export const signed = (d: Draft, signature: string): Draft => (signature ? { ...d, html: `<br><br><div data-signature>${signature}</div>${d.html}` } : d);

/** A draft as it is kept: the listed fields and the body apart, with nothing dropped. */
export function toMail(d: Draft, folder: string, at = Date.now()): [Mail, Content] {
  return [{
    id: d.id, thread: d.thread, from: "Me", email: ME, to: split(d.to), cc: split(d.cc), bcc: split(d.bcc), subject: d.subject, preview: previewOf(d.text),
    at, unread: false, flagged: false, important: d.importance === "high", importance: d.importance, receipt: d.receipt, sendAt: d.sendAt, files: d.files, folder,
  }, { id: d.id, text: d.text, html: d.html }];
}
export const fromMail = (m: Mail, c: Content): Draft => ({
  id: m.id, thread: m.thread, to: m.to.join(", "), cc: m.cc.join(", "), bcc: (m.bcc ?? []).join(", "), subject: m.subject, text: c.text, html: c.html ?? htmlOf(c.text),
  files: m.files, importance: m.importance, receipt: m.receipt, sendAt: m.sendAt,
});

/** The reasons to stop before sending, the ones a company mail client is expected to raise. */
export function checks(d: Draft): string[] {
  const all = [...split(d.to), ...split(d.cc), ...split(d.bcc)], out: string[] = [];
  const outside = all.filter(external);
  if (outside.length) out.push(`Going outside the company: ${outside.join(", ")}`);
  if (all.length > 10) out.push(`${all.length} people will receive this.`);
  if (!d.subject.trim()) out.push("There is no subject.");
  const own = d.text.split(/\nFrom: .*\nSent: /)[0];
  if (/\battach(ed|ment|ing)?\b/i.test(own) && !d.files.length) out.push("You mention an attachment but none is added.");
  return out;
}

/** Whether a reply still goes where the server would send it by itself. */
export const asOffered = (d: Draft) => {
  const same = (a: string, b = "") => String(split(a).map((x) => x.toLowerCase()).sort()) === String(split(b).map((x) => x.toLowerCase()).sort());
  return d.source?.how === "forward" || (same(d.to, d.source?.to) && same(d.cc, d.source?.cc) && !split(d.bcc).length);
};
