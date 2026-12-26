import DOMPurify from "dompurify";
import { COMPANY, ME, type Mail } from "./mail";

const domainOf = (email: string) => email.slice(email.lastIndexOf("@") + 1).toLowerCase();
/** Only an account at the company has an outside: on a personal one every sender would be marked. */
export const external = (email: string) => !!email && ME.endsWith(`@${COMPANY}`) && domainOf(email) !== COMPANY;

/** CSS that could fetch something. A backslash counts: escapes can spell url() in disguise. */
const fetching = /url\s*\(|image-set|@import|\\/i;

/**
 * Cleans a formatted mail. No scripts, forms, frames or media. Remote pictures are removed unless asked for.
 * The app's own content policy is the second lock: it never runs inline script.
 */
export function clean(html: string, images: boolean): { html: string; blocked: number } {
  let blocked = 0;
  const purify = DOMPurify(window);
  purify.addHook("afterSanitizeAttributes", (el) => {
    const src = el.getAttribute("src");
    if (el.tagName === "IMG" && src && !/^data:image\//i.test(src)) {
      // Only https is ever loaded. Relative and cid: addresses would resolve against the app itself.
      if (!images || !/^https:\/\//i.test(src)) { el.removeAttribute("src"); blocked++; }
    }
    const style = el.getAttribute("style");
    if (style && fetching.test(style)) { el.removeAttribute("style"); blocked++; }
  });
  purify.addHook("uponSanitizeElement", (node) => {
    if (node.nodeName === "STYLE" && fetching.test(node.textContent ?? "")) { node.textContent = ""; blocked++; }
  });
  const out = purify.sanitize(html, {
    FORCE_BODY: true,
    FORBID_TAGS: ["form", "input", "button", "select", "textarea", "iframe", "frame", "object", "embed", "video", "audio", "source", "track", "picture", "svg", "math", "link", "meta", "base"],
    FORBID_ATTR: ["srcset", "background", "poster", "ping", "action", "formaction", "id", "name"],
  });
  return { html: out, blocked };
}

/** Outlook's Safe Links wraps the real address. Shown to the reader; the wrapped link is still the one opened. */
export function destination(href: string): URL | null {
  try {
    const url = new URL(href);
    const inner = url.hostname.endsWith("safelinks.protection.outlook.com") ? url.searchParams.get("url") : null;
    return inner ? new URL(inner) : url;
  } catch { return null; }
}

/** Why opening this link deserves a second look, or null. */
export function doubt(href: string, label: string): string | null {
  const to = destination(href);
  if (!to || !["https:", "http:", "mailto:"].includes(to.protocol)) return "This is not an ordinary web or mail link.";
  if (to.protocol === "mailto:") return null;
  const shown = label.trim().match(/^(?:https?:\/\/)?(?:www\.)?((?:[\w-]+\.)+[a-z]{2,})(?:[/?#:]|$)/i)?.[1]?.toLowerCase();
  if (shown && shown !== to.hostname && !to.hostname.endsWith(`.${shown}`)) return `The text shows ${shown}, but the link goes to ${to.hostname}.`;
  if (to.hostname.includes("xn--")) return "The address uses look-alike characters.";
  if (to.protocol === "http:") return "The connection is not encrypted.";
  if (to.username) return "The address hides a user name before the real site.";
  return null;
}

const RISKY = /\.(exe|scr|bat|cmd|com|js|jse|vbs|ps1|msi|jar|app|pkg|dmg|command|sh|html?|svg|iso|lnk|docm|xlsm|pptm)$/i;
export const risky = (file: string) => RISKY.test(file);

/** Signs of phishing worth showing. A hint, never a verdict: the company's own filter is the real check. */
export function warnings(m: Mail): string[] {
  const out: string[] = [], domain = domainOf(m.email);
  const plain = (d: string) => d.replace(/0/g, "o").replace(/1/g, "l").replace(/rn/g, "m");
  if (external(m.email) && plain(domain).includes(plain(COMPANY).split(".")[0])) out.push(`${domain} looks like your company's domain but is not.`);
  if (external(m.email) && /password|verify your|urgent|account.*(locked|suspended)|gift card/i.test(`${m.subject} ${m.preview}`)) out.push("An outside sender is asking for urgent action on an account or payment.");
  if (m.files.some(risky)) out.push("It has an attachment type that can run code.");
  return out;
}
