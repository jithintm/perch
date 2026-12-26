import type { Rule } from "./rules";

export interface Signature { id: string; name: string; html: string }
export type Template = Signature;
export type MailNotices = "all" | "chosen" | "off";
export interface MailSettings { notices: MailNotices; density: "compact" | "cozy"; conversations: boolean; focused: boolean; markRead: boolean; undoSeconds: number; replyDefault: "reply" | "all" }
export interface CalendarSettings { weekStart: number; workDays: number[]; dayStart: number; reminder: number; minutes: number }
export interface Settings {
  mail: MailSettings; calendar: CalendarSettings;
  signatures: Signature[]; signNew: string; signReply: string; templates: Template[];
  auto: { on: boolean; from: string; until: string; inside: string; outside: string };
  blocked: string[]; ignored: number[]; rules: Rule[];
}
export const DEFAULTS: Settings = {
  mail: { notices: "all", density: "compact", conversations: true, focused: true, markRead: true, undoSeconds: 10, replyDefault: "reply" },
  calendar: { weekStart: 1, workDays: [1, 2, 3, 4, 5], dayStart: 8, reminder: 15, minutes: 30 },
  signatures: [], signNew: "", signReply: "", templates: [{ id: "t1", name: "Looks good", html: "Looks good to me, please go ahead.<br>" }],
  auto: { on: false, from: "", until: "", inside: "", outside: "" },
  blocked: [], ignored: [], rules: [],
};
/** Settings saved by an older build gain the newer ones. */
export const filled = (s: Partial<Settings>): Settings => ({ ...DEFAULTS, ...s, mail: { ...DEFAULTS.mail, ...s.mail }, calendar: { ...DEFAULTS.calendar, ...s.calendar }, auto: { ...DEFAULTS.auto, ...s.auto } });
