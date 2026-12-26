/** A built-in folder name, or the id of one the user made. */
export type Folder = string;
export interface Invite { start: number; end: number; where: string; join?: string; organizer?: string; attendees?: string[]; notes?: string; answer?: "accepted" | "tentative" | "declined" }
export interface Mail {
  id: number; thread: number; from: string; email: string; to: string[]; cc: string[];
  subject: string; preview: string; at: number;
  unread: boolean; flagged: boolean; important: boolean; files: string[]; folder: Folder;
  label?: string; pinned?: boolean; snoozed?: number; later?: boolean; invite?: Invite; reported?: boolean;
  other?: boolean; bcc?: string[]; importance?: "high" | "low"; receipt?: boolean; sendAt?: number; categories?: string[];
  /** Where an answer goes when the sender asks for somewhere else. */
  replyTo?: string[];
}

/** Bodies are kept apart and read only when needed, so a large mailbox stays small in memory. */
export interface Content { id: number; text: string; html?: string; eventId?: string }
export type Full = Mail & Content;
export const previewOf = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, 140);

/** The signed-in address. Sample mail is addressed to the one set here. */
export let ME = "you@example.com";
export const setMe = (address: string) => { ME = address; };
export const COMPANY = "example.com";

const PEOPLE = ["Priya Nair", "Daniel Okafor", "Mei Tanaka", "Arjun Menon", "Sofia Rossi", "Lukas Becker", "Fatima Haddad", "Noah Williams", "Ana Souza", "Ravi Krishnan", "Elena Petrova", "Tomás García"];
const TOPICS = ["Quarterly budget review", "Deployment window for Friday", "Invoice 4471 approval", "Interview feedback", "Kubernetes upgrade plan", "Offsite travel booking", "Security audit findings", "Release notes draft", "Database migration rollback", "Holiday schedule", "Contract renewal", "On-call handover"];
const LINES = ["Can you take a look before tomorrow?", "I have attached the latest version.", "Sharing the notes from our call.", "This is blocked until we get approval.", "Thanks, that works for me.", "Moving this to next week.", "The numbers changed since the last draft.", "Please confirm the date."];
export const address = (name: string, domain = COMPANY) => `${name.toLowerCase().normalize("NFD").replace(/[^a-z ]/g, "").replace(/ /g, ".")}@${domain}`;

/** A few hand-made mails that exercise formatted bodies, outside senders, phishing, invites and attachments. */
function specials(now: number): Partial<Full>[] {
  const hour = 3_600_000;
  return [
    { from: "Cloud Weekly", email: "news@cloudweekly.test", subject: "This week in platform engineering", unread: true, html: `<table width="100%" style="background:#f4f4f8;padding:24px"><tr><td><h2 style="color:#3b3bb3">Platform weekly</h2><p>Kubernetes, Go and SRE links.</p><img src="https://picsum.photos/560/160" alt="Banner"><img src="https://picsum.photos/1/1" width="1" height="1" alt=""><p><a href="https://kubernetes.io/blog/">Read the Kubernetes blog</a></p></td></tr></table>` },
    { from: "IT Helpdesk", email: "support@examp1e-login.test", subject: "Urgent: your password expires today", unread: true, important: true, html: `<p>Your mailbox will be locked. Verify now:</p><p><a href="https://examp1e-login.test/reset">https://login.microsoftonline.com</a></p>`, files: ["password_reset.html"] },
    { from: "Deals", email: "offers@shop.test", subject: "Year-end offers", html: `<p>Offers inside.</p><img src="https://pixel.shop.test/open.gif" alt="">` },
    { from: "Priya Nair", email: address("Priya Nair"), subject: "Architecture review", unread: true, label: "Confidential", html: `<p>Let us walk through the <b>migration plan</b>.</p><ul><li>Cut-over steps</li><li>Rollback</li></ul>`, invite: { start: now + 2 * hour, end: now + 3 * hour, where: "Teams", join: "https://teams.microsoft.com/l/meetup-join/sample", organizer: "Priya Nair", attendees: ["Priya Nair", "You", "Daniel Okafor", "Mei Tanaka"], notes: "Cut-over steps and rollback. Read the migration plan first." } },
    { from: "Daniel Okafor", email: address("Daniel Okafor"), subject: "Signed contract", files: ["contract.pdf", "pricing.xlsx"], flagged: true, text: "Signed copy and the pricing sheet are attached." },
  ];
}

/** Sample mail, the same on every run, newest first. Stands in until the Outlook connection exists. */
export function sample(count: number, now = Date.now()): Full[] {
  let seed = 7;
  const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const special = specials(now);
  return Array.from({ length: count }, (_, id) => {
    const from = PEOPLE[next(PEOPLE.length)], topic = TOPICS[next(TOPICS.length)], reply = next(3) === 0;
    const mail: Omit<Full, "preview"> = {
      id, thread: reply ? 1_000_000 + Math.floor(id / 90) * 100 + TOPICS.indexOf(topic) : id, from, email: address(from), to: [ME], cc: next(4) === 0 ? [address(PEOPLE[next(PEOPLE.length)])] : [],
      subject: reply ? `Re: ${topic}` : topic,
      text: `${LINES[next(LINES.length)]} ${LINES[next(LINES.length)]}\n\nAbout: ${topic.toLowerCase()}.\n\n${from.split(" ")[0]}`,
      at: now - id * 47 * 60_000 - next(40) * 60_000,
      unread: id < 40 && next(2) === 0, flagged: next(40) === 0, important: next(30) === 0,
      files: next(6) === 0 ? [`${topic.split(" ")[0].toLowerCase()}.pdf`] : [],
      folder: next(12) === 0 ? "sent" : next(5) === 0 ? "archive" : id > 20 && next(15) === 0 ? "releases" : id > 20 && next(15) === 0 ? "finance" : "inbox",
    };
    const own = special[id];
    // Some automated mail, so the Other tab has something in it.
    if (!own && id % 17 === 9) { const bot = `Build ${id % 2 ? "succeeded" : "failed"}: api-gateway`; return { ...mail, thread: id, from: "CI Bot", email: `no-reply@${COMPANY}`, subject: bot, text: `${bot}. See the pipeline for details.`, preview: `${bot}. See the pipeline for details.`, files: [], cc: [] }; }
    if (!own) return { ...mail, preview: previewOf(mail.text) };
    const text = own.text ?? own.html?.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim() ?? mail.text;
    return { ...mail, thread: id, cc: [], files: [], flagged: false, important: false, unread: false, ...own, folder: "inbox", text, preview: previewOf(text) };
  });
}
