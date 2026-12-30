import { describe, expect, it } from "vitest";
import { buildCalendar, datedReminders, digest, shouldNotify, type CalendarOptions } from "../src/domain/reminders";
import { readReminderSettings, writeReminderSettings, clearReminderSettings } from "../src/storage/reminderState";
import { claim, item, NOW, shop, TODAY } from "./fixtures";

const opts: CalendarOptions = { withLabels: false, titles: { return_by: "Return", send_by: "Send", refund_due: "Refund" }, name: "Dates", joiner: " : ", alarmDaysBefore: 1 };

describe("dated reminders", () => {
  it("lists the last day to return, to send a claim and each refund due, from today on, in date order", () => {
    const claims = [
      shop({ id: "s", returnBy: "2026-06-20" }),
      claim({ id: "h", needsRequest: true, claimBy: "2026-06-18", items: [item({ id: "a", due: "2026-06-25" }), item({ id: "b", due: "2026-06-16" })] }),
    ];
    expect(datedReminders(claims, TODAY).map((r) => [r.date, r.kind, r.uid])).toEqual([
      ["2026-06-16", "refund_due", "h:refund_due:b"],
      ["2026-06-18", "send_by", "h:send_by"],
      ["2026-06-20", "return_by", "s:return_by"],
      ["2026-06-25", "refund_due", "h:refund_due:a"],
    ]);
  });
  it("skips the past, what is done, archived or cancelled, and refunds on hold until the item is sent back", () => {
    const claims = [
      shop({ id: "past", returnBy: "2026-06-10" }),
      shop({ id: "sent", returnBy: "2026-06-20", returnedDate: "2026-06-14", items: [item({ id: "x", due: "2026-06-28" })] }),
      shop({ id: "wait", returnBy: "2026-06-22", items: [item({ id: "y", due: "2026-06-23" })] }),
      claim({ id: "recv", items: [item({ due: "2026-06-30", received: 1000 })] }),
      claim({ id: "ref", items: [item({ due: "2026-06-30", refused: true })] }),
      claim({ id: "arch", archived: true, items: [item({ due: "2026-06-30" })] }),
      claim({ id: "canc", cancelled: true, items: [item({ due: "2026-06-30" })] }),
      claim({ id: "sentreq", needsRequest: true, claimBy: "2026-06-30", sentDate: "2026-06-12", items: [] }),
    ];
    expect(datedReminders(claims, TODAY).map((r) => r.uid)).toEqual(["wait:return_by", "sent:refund_due:x"]);
  });
  it("keeps today and goes far enough ahead for the default two-year claim deadline", () => {
    const r = datedReminders([claim({ id: "t", items: [item({ id: "a", due: TODAY }), item({ id: "b", due: "2028-08-01" }), item({ id: "c", due: "2028-08-30" })] })], TODAY);
    expect(r.map((x) => x.date)).toEqual([TODAY, "2028-08-01"]); // 800 days ahead at most
    const h = datedReminders([claim({ id: "h", needsRequest: true, claimBy: "2028-06-15", items: [] })], TODAY); // proposed: date + 2 years
    expect(h.map((x) => x.kind)).toEqual(["send_by"]);
  });
});

describe("calendar file", () => {
  const items = datedReminders([shop({ id: "s", label: "Shoes; red, size 42", returnBy: "2026-06-20" })], TODAY);
  it("is a valid iCalendar: CRLF lines, all-day events, a morning alarm the day before, stable ids", () => {
    const ics = buildCalendar(items, opts, NOW);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(ics).not.toMatch(/[^\r]\n/);
    expect(ics).toContain("DTSTART;VALUE=DATE:20260620\r\nDTEND;VALUE=DATE:20260621");
    expect(ics).toContain("UID:s%3Areturn_by@mes-depenses");
    expect(ics).toContain("TRIGGER:-PT15H"); // 9:00 the day before an all-day event
    expect(ics).toContain("DTSTAMP:20260615T100000Z");
  });
  it("puts nothing from the expense in the events unless asked: the title is generic", () => {
    expect(buildCalendar(items, opts, NOW)).not.toContain("Shoes");
    const ics = buildCalendar(items, { ...opts, withLabels: true }, NOW);
    expect(ics).toContain("SUMMARY:Return : Shoes\\; red\\, size 42");
  });
  it("rings the same morning when the day before is already past, and marks updates", () => {
    const today = datedReminders([shop({ id: "s", returnBy: TODAY })], TODAY);
    expect(buildCalendar(today, opts, NOW)).toContain("TRIGGER:PT9H");
    expect(buildCalendar(items, opts, NOW)).toContain(`SEQUENCE:${Math.floor(NOW / 1000)}`);
    expect(buildCalendar(items, opts, NOW)).toContain("LAST-MODIFIED:20260615T100000Z");
  });
  it("keeps a lone carriage return out of the file, and ids that differ stay different", () => {
    const odd = datedReminders([shop({ id: "é", label: "a\rb\u0001c", returnBy: "2026-06-20" }), shop({ id: "è", returnBy: "2026-06-20" })], TODAY);
    const ics = buildCalendar(odd, { ...opts, withLabels: true }, NOW);
    expect(ics).not.toMatch(/\r(?!\n)/);
    expect(ics).toContain("SUMMARY:Return : a\\nbc");
    expect(new Set(ics.match(/^UID:.*$/gm)).size).toBe(2);
  });
  it("alarms the same morning, or several days before", () => {
    expect(buildCalendar(items, { ...opts, alarmDaysBefore: 0 }, NOW)).toContain("TRIGGER:PT9H");
    expect(buildCalendar(items, { ...opts, alarmDaysBefore: 3 }, NOW)).toContain("TRIGGER:-P2DT15H");
  });
  it("folds long lines at 75 bytes without cutting a character", () => {
    const long = datedReminders([shop({ id: "s", label: "é".repeat(120), returnBy: "2026-06-20" })], TODAY);
    const ics = buildCalendar(long, { ...opts, withLabels: true }, NOW);
    for (const line of ics.split("\r\n")) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    expect(ics.replace(/\r\n /g, "")).toContain("é".repeat(120));
  });
});

describe("daily notification", () => {
  const todo = digest([shop({ id: "s", returnBy: "2026-06-13" }), shop({ id: "t", returnBy: "2026-06-20" })], TODAY);
  it("counts what is overdue and what is coming up, numbers only", () => {
    expect(todo).toEqual({ overdue: 1, soon: 1 });
  });
  it("fires once a day, only when switched on and something is to do", () => {
    expect(shouldNotify({ enabled: true, lastNotified: "" }, todo, TODAY)).toBe(true);
    expect(shouldNotify({ enabled: true, lastNotified: TODAY }, todo, TODAY)).toBe(false);
    expect(shouldNotify({ enabled: true, lastNotified: "2026-06-14" }, todo, TODAY)).toBe(true);
    expect(shouldNotify({ enabled: false, lastNotified: "" }, todo, TODAY)).toBe(false);
    expect(shouldNotify({ enabled: true, lastNotified: "" }, { overdue: 0, soon: 0 }, TODAY)).toBe(false);
  });
});

describe("reminder settings on the device", () => {
  const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }; };
  it("round-trips, ignores garbage and is cleared by an erase", () => {
    const s = mem();
    expect(readReminderSettings(s)).toEqual({ enabled: false, lastNotified: "" });
    writeReminderSettings({ enabled: true, lastNotified: "2026-06-15" }, s);
    expect(readReminderSettings(s)).toEqual({ enabled: true, lastNotified: "2026-06-15" });
    s.setItem("refund-tracker-reminders", JSON.stringify({ enabled: "yes", lastNotified: "tomorrow" }));
    expect(readReminderSettings(s)).toEqual({ enabled: false, lastNotified: "" });
    s.setItem("refund-tracker-reminders", "{oops");
    expect(readReminderSettings(s)).toEqual({ enabled: false, lastNotified: "" });
    writeReminderSettings({ enabled: true, lastNotified: "" }, s);
    clearReminderSettings(s);
    expect(readReminderSettings(s).enabled).toBe(false);
  });
});
