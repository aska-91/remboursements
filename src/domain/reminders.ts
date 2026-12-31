import type { Claim, Ymd } from "./types";
import { addDays, toYmd } from "./dates";
import { buildAlerts } from "./alerts";
import { awaitingReturn, isShop, itemOpen, requestPending, returnMoot } from "./status";

/** What a dated reminder is about. */
export type ReminderKind = "return_by" | "send_by" | "refund_due";

export interface DatedReminder {
  /** Stable, so that importing the calendar file again updates the events instead of duplicating them. */
  uid: string;
  date: Ymd;
  kind: ReminderKind;
  claimId: string;
  /** Free text from the expense; only used when the person chose to put descriptions in the calendar. */
  label: string;
}

/** How far ahead the calendar file looks (nothing of the past: overdue items are in the "to do" list). */
export const CALENDAR_DAYS = 800; // a claim deadline is proposed at date + 2 years: it must fit

/**
 * Every date the person has to act on or watch, from today on: last day to return an item, last day to send a claim
 * to the insurer, and the date a refund is due. Expenses that are archived, cancelled or already dealt with give none, nor do lines without an expected amount.
 */
export function datedReminders(claims: Claim[], today: Ymd): DatedReminder[] {
  const out: DatedReminder[] = [];
  const last = addDays(today, CALENDAR_DAYS);
  const add = (date: Ymd, kind: ReminderKind, c: Claim, suffix = "") => {
    if (!date || date < today || date > last) return;
    out.push({ uid: `${c.id}:${kind}${suffix}`, date, kind, claimId: c.id, label: c.label });
  };
  for (const c of claims) {
    if (c.archived || c.cancelled) continue;
    if (isShop(c) && !c.returnedDate && !returnMoot(c)) add(c.returnBy, "return_by", c);
    if (!isShop(c) && requestPending(c)) add(c.claimBy, "send_by", c);
    if (awaitingReturn(c)) continue; // refund lines are on hold until the item is sent back
    for (const i of c.items) if (i.expected > 0 && itemOpen(c, i, today) && i.received == null) add(i.due, "refund_due", c, `:${i.id}`);
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.uid.localeCompare(b.uid));
}

export interface CalendarOptions {
  /** Put the expense's description in the event. Off by default: a calendar is usually synchronised to a server. */
  withLabels: boolean;
  /** Text for each kind, in the active language. */
  titles: Record<ReminderKind, string>;
  /** Name of the whole calendar. */
  name: string;
  /** Between the title and the description ("Return : Shoes"), which depends on the language's typography. */
  joiner: string;
  /** Alarm: this many days before (0 = the morning of that day). */
  alarmDaysBefore: number;
}

const fold = (line: string): string => {
  // Lines are cut at 75 bytes; continuation lines start with a space (RFC 5545). Cut between characters, not bytes of one.
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const parts: string[] = [];
  let cur = "";
  for (const ch of line) {
    if (enc.encode(cur + ch).length > (parts.length ? 74 : 75)) { parts.push(cur); cur = ch; } else cur += ch;
  }
  parts.push(cur);
  return parts.join("\r\n ");
};
const esc = (s: string) =>
  s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r\n|\r|\n/g, "\\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
const compact = (d: Ymd) => d.replace(/-/g, "");
const stamp = (now: number) => new Date(now).toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");

/** An iCalendar file with one all-day event and one morning alarm per date. Opened by any calendar app, nothing is sent anywhere by this app. */
export function buildCalendar(items: DatedReminder[], opts: CalendarOptions, now: number): string {
  const todayYmd = toYmd(now);
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Mes depenses//Reminders//EN", "CALSCALE:GREGORIAN", `X-WR-CALNAME:${esc(opts.name)}`];
  // The alarm of a date that is today, or whose "day before" has already gone, rings the same morning instead of in the past.
  const alarm = (date: Ymd) => {
    const n = opts.alarmDaysBefore;
    if (n <= 0 || addDays(date, -n) < todayYmd) return "TRIGGER:PT9H";
    return `TRIGGER:-P${n - 1 > 0 ? `${n - 1}D` : ""}T15H`;
  };
  for (const r of items) {
    const title = opts.withLabels && r.label.trim() ? `${opts.titles[r.kind]}${opts.joiner}${r.label.trim()}` : opts.titles[r.kind];
    lines.push(
      "BEGIN:VEVENT",
      `UID:${encodeURIComponent(r.uid)}@mes-depenses`,
      `DTSTAMP:${stamp(now)}`,
      `LAST-MODIFIED:${stamp(now)}`,
      // Grows with each export, so that a calendar app takes a changed date for an update of the same event.
      `SEQUENCE:${Math.floor(now / 1000)}`,
      `DTSTART;VALUE=DATE:${compact(r.date)}`,
      `DTEND;VALUE=DATE:${compact(addDays(r.date, 1))}`,
      `SUMMARY:${esc(title)}`,
      "TRANSP:TRANSPARENT",
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      `DESCRIPTION:${esc(title)}`,
      alarm(r.date),
      "END:VALARM",
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}

/** What there is to do today, as numbers only (nothing from the expenses goes into a system notification). */
export interface Digest {
  overdue: number;
  soon: number;
}

export function digest(claims: Claim[], today: Ymd): Digest {
  const alerts = buildAlerts(claims, today);
  return { overdue: alerts.filter((a) => a.severity === 0).length, soon: alerts.filter((a) => a.severity === 1).length };
}

export const digestTotal = (d: Digest) => d.overdue + d.soon;

export interface ReminderSettings {
  enabled: boolean;
  /** Day of the last notification ("YYYY-MM-DD"), so that there is at most one a day. */
  lastNotified: Ymd;
}

/** Notify when switched on, something is to do, and it has not been done today. */
export function shouldNotify(s: ReminderSettings, d: Digest, today: Ymd): boolean {
  return s.enabled && digestTotal(d) > 0 && s.lastNotified !== today;
}
