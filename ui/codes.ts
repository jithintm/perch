/* Sign-in codes and sign-in links, found in the words of a mail. Missing one is fine; offering a wrong one is not. */

/** Worth reading the whole mail for: the first lines often stop short of the code. */
export const mayHold = (subject: string, preview: string) => /\b(code|otp|passcode|one[- ]time|verif\w*|sign[- ]?in|log[- ]?in|magic link|2fa|two[- ]factor|confirm your|activate)\b/i.test(`${subject} ${preview}`);

const CUE = /\b(code|otp|passcode|one[- ]time (password|pin)|pin)\b/gi;
/** Codes that are not for signing in. */
const OTHER = /\b(promo|discount|coupon|offer|referral|voucher|gift|zip|postal|area|country|error|status|source|qr|dress)\s*$/i;

export function codeIn(subject: string, text: string): string | undefined {
  const all = `${subject}\n${text}`.replace(/\s+/g, " ");
  const cues = [...all.matchAll(CUE)].filter((m) => !OTHER.test(all.slice(Math.max(0, m.index - 12), m.index)));
  if (!cues.length) return;
  let best: { code: string; far: number } | undefined;
  for (const m of all.matchAll(/(?<![\w#$€£₹.,:/+-])(\d{3}[ -]\d{3}|\d{4,8}|[A-Z0-9]{6,8})(?![\w%]|[.,:/-]\d| \d{3})/g)) {
    const raw = m[1], code = raw.replace(/[ -]/g, "");
    if (!/\d/.test(code) || /^(19|20)\d\d$/.test(code)) continue;
    const before = all.slice(Math.max(0, m.index - 16), m.index);
    if (/(order|invoice|ticket|account|ref(erence)?|call|phone|rs\.?|inr|usd|no\.)\W*$/i.test(before) || /\d[ -]$/.test(before)) continue;
    for (const c of cues) {
      // "Your code is 1234" or "1234 is your code".
      const gap = m.index >= c.index ? m.index - c.index - c[0].length : c.index - m.index - raw.length;
      if (gap >= 0 && gap <= (m.index >= c.index ? 60 : 30) && (!best || gap < best.far)) best = { code, far: gap };
    }
  }
  return best?.code;
}

/** The last two labels of a host, or three where the second is only a kind, as in example.co.in. */
const site = (host: string) => {
  const parts = host.toLowerCase().split(".");
  return parts.slice(parts.length > 2 && parts.at(-1)!.length === 2 && parts.at(-2)!.length <= 3 ? -3 : -2).join(".");
};
export const sameSite = (host: string, email: string) => !!email.split("@")[1] && site(host) === site(email.split("@")[1]);

export interface SignIn { url: string; host: string }
export function linkIn(subject: string, html: string): SignIn | undefined {
  const asks = /\b(sign[- ]?in|log[- ]?in|magic link|verif\w*|confirm your|activate)\b/i;
  const page = new DOMParser().parseFromString(html, "text/html");
  if (!asks.test(`${subject} ${page.body.textContent}`)) return;
  for (const a of page.querySelectorAll("a[href]")) {
    const words = (a.textContent ?? "").replace(/\s+/g, " ").trim();
    if (words.length > 40 || !/^((click|tap) (here )?to )?(sign[- ]?in|log[- ]?in|verify|confirm (your )?(e-?mail|account|sign)|activate|magic)/i.test(words)) continue;
    let to: URL;
    try { to = new URL(a.getAttribute("href")!); } catch { continue; }
    if (to.protocol === "https:" && !to.username) return { url: to.href, host: to.hostname };
  }
}
