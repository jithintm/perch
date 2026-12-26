import { address, ME, previewOf, type Full } from "./mail";

/** Conversations between several people, each reply quoting what came before, as real threads do. */
type Turn = [from: string, minutesAgo: number, to: string[], cc: string[], html: string, extra?: Partial<Full>];
const YOU = "You";
const who = (name: string) => (name === YOU ? ME : name.includes("@") ? name : address(name));
export const first = (name: string) => (name.includes("@") ? name.split("@")[0] : name.split(" ")[0]);

const TALKS: { subject: string; turns: Turn[] }[] = [
  { subject: "Payments API cut-over plan", turns: [
    ["Priya Nair", 320, [YOU], ["Daniel Okafor", "Mei Tanaka"], "<p>Draft plan for Friday’s cut-over is attached. Can each of you check your part?</p>", { files: ["cutover-plan.pdf"] }],
    ["Daniel Okafor", 260, ["Priya Nair"], [YOU, "Mei Tanaka"], "<p>Database part looks fine. We need a <b>30 minute read-only window</b>.</p>"],
    [YOU, 190, ["Priya Nair", "Daniel Okafor"], ["Mei Tanaka"], "<p>I can take the traffic switch. Rollback is one flag.</p>"],
    ["Mei Tanaka", 95, ["Priya Nair"], [YOU, "Daniel Okafor", "Arjun Menon"], "<p>Adding Arjun for the on-call handover. Alerts are muted from 6 to 7.</p>"],
    ["Arjun Menon", 12, [YOU, "Priya Nair"], ["Mei Tanaka", "Daniel Okafor"], "<p>Happy to cover. Can you share the rollback flag name?</p>", { unread: true }],
  ] },
  { subject: "On-call rota for January", turns: [
    ["Ravi Krishnan", 1500, [YOU, "Elena Petrova", "Tomás García"], [], "<p>Please pick your January weeks.</p>"],
    ["Elena Petrova", 700, ["Ravi Krishnan"], [YOU, "Tomás García"], "<p>I will take the first week.</p>"],
    ["Tomás García", 180, ["Ravi Krishnan"], [YOU, "Elena Petrova"], "<p>Second week for me. Swapping the third is fine too.</p>"],
    [YOU, 150, ["Ravi Krishnan"], ["Elena Petrova", "Tomás García"], "<p>Third week then.</p>"],
    ["Ravi Krishnan", 30, [YOU, "Elena Petrova", "Tomás García"], [], "<p>Done, the rota is updated. Thanks all.</p>", { unread: true, files: ["rota-january.xlsx"] }],
  ] },
  { subject: "Monitoring quote", turns: [
    ["sales@vendor.test", 2900, [YOU], [], "<p>Here is the quote you asked for. It holds for 30 days.</p>", { files: ["quote.pdf"] }],
    [YOU, 2500, ["Ana Souza"], [], "<p>Ana, does this fit the budget?</p>"],
    ["Ana Souza", 800, [YOU], ["Lukas Becker"], "<p>It fits if we drop the second region. Lukas, any concern?</p>"],
    ["Lukas Becker", 45, ["Ana Souza", YOU], [], "<p>No concern, one region is enough for now.</p>", { unread: true }],
  ] },
];

export function talks(now = Date.now()): Full[] {
  return TALKS.flatMap(({ subject, turns }, t) => {
    let quoted = "";
    return turns.map(([from, ago, to, cc, body, extra], i): Full => {
      const at = now - ago * 60_000, html = body + quoted;
      const name = from.includes("@") ? "Vendor Sales" : from;
      quoted = `<blockquote><p>On ${new Date(at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}, ${from === YOU ? "you" : name} wrote:</p>${html}</blockquote>`;
      const text = html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
      return {
        id: 2_000_000 + t * 100 + i, thread: 2_000_000 + t * 100, from: name, email: who(from), to: to.map(who), cc: cc.map(who),
        subject: i ? `Re: ${subject}` : subject, preview: previewOf(body.replace(/<[^>]*>/g, " ")), text, html, at,
        unread: false, flagged: false, important: false, files: [], folder: from === YOU ? "sent" : "inbox", ...extra,
      };
    });
  });
}
