import type { Mail } from "./mail";

/** Field names are Outlook's own (messageRulePredicates and messageRuleActions), so syncing them later is direct. */
export interface Predicates {
  senderIs?: string; senderContains?: string; recipientContains?: string; subjectContains?: string; bodyContains?: string;
  sentToMe?: boolean; sentOnlyToMe?: boolean; sentCcMe?: boolean; hasAttachments?: boolean; importance?: "" | "high" | "low";
}
export interface Actions { moveToFolder?: string; delete?: boolean; markAsRead?: boolean; markImportance?: "" | "high" | "low"; assignCategory?: string }
export interface Rule { id: string; name: string; on: boolean; when: Predicates; except: Predicates; then: Actions; stop: boolean }

export const newRule = (patch: Partial<Rule> = {}): Rule => ({ id: `r${Date.now().toString(36)}`, name: "", on: true, when: {}, except: {}, then: {}, stop: true, ...patch });

/** Comma separated words mean any one of them. */
const any = (needles: string, hay: string) => needles.split(",").map((n) => n.trim().toLowerCase()).filter(Boolean).some((n) => hay.toLowerCase().includes(n));

/** One result per condition that has been filled in. */
function results(p: Predicates, m: Mail, body: string, me: string): boolean[] {
  const out: boolean[] = [];
  if (p.senderIs?.trim()) out.push(p.senderIs.split(",").map((a) => a.trim().toLowerCase()).includes(m.email.toLowerCase()));
  if (p.senderContains?.trim()) out.push(any(p.senderContains, `${m.from} ${m.email}`));
  if (p.recipientContains?.trim()) out.push(any(p.recipientContains, [...m.to, ...m.cc].join(" ")));
  if (p.subjectContains?.trim()) out.push(any(p.subjectContains, m.subject));
  if (p.bodyContains?.trim()) out.push(any(p.bodyContains, body));
  if (p.sentToMe) out.push(m.to.includes(me));
  if (p.sentOnlyToMe) out.push(m.to.length === 1 && m.to[0] === me && !m.cc.length);
  if (p.sentCcMe) out.push(m.cc.includes(me));
  if (p.hasAttachments) out.push(m.files.length > 0);
  if (p.importance) out.push((m.importance ?? (m.important ? "high" : "")) === p.importance);
  return out;
}
/** Every filled condition must hold and no exception may. A rule with no condition matches nothing. */
export function matches(rule: Rule, m: Mail, body: string, me: string): boolean {
  const when = results(rule.when, m, body, me);
  return when.length > 0 && when.every(Boolean) && !results(rule.except, m, body, me).some(Boolean);
}

export interface Outcome { before: Mail[]; after: Mail[]; missing: string[] }
/** Runs the switched-on rules in order over the mail given. Nothing is changed: the caller saves `after`. */
export function run(rules: Rule[], mails: Mail[], bodies: Map<number, string>, folders: Set<string>, me: string): Outcome {
  const before: Mail[] = [], after: Mail[] = [], missing = new Set<string>();
  for (const original of mails) {
    let m = original;
    for (const r of rules) {
      if (!r.on || !matches(r, m, bodies.get(m.id) ?? m.preview, me)) continue;
      const a = r.then, next = { ...m };
      if (a.markAsRead) next.unread = false;
      if (a.markImportance) { next.importance = a.markImportance; next.important = a.markImportance === "high"; }
      if (a.assignCategory && !next.categories?.includes(a.assignCategory)) next.categories = [...(next.categories ?? []), a.assignCategory];
      if (a.delete) next.folder = "deleted";
      else if (a.moveToFolder) { if (folders.has(a.moveToFolder)) next.folder = a.moveToFolder; else missing.add(r.name); }
      m = next;
      if (r.stop) break;
    }
    if (JSON.stringify(m) !== JSON.stringify(original)) { before.push(original); after.push(m); }
  }
  return { before, after, missing: [...missing] };
}
