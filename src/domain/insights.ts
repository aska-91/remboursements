/**
 * Statistics for the "Insights" view: where the money goes, how spending moves, how well and how fast refunds come back.
 * Pure functions over the expenses (nothing is stored); cancelled expenses are never counted, and neither are
 * expenses dated after today.
 */
import type { Cents, Claim, Group, Source, Ymd } from "./types";
import { GROUPS, SOURCES, groupOf } from "./types";
import { addDays, addMonths, daysBetween, endOfMonth, startOfMonth } from "./dates";
import { claimReceived, isUpcoming, outOfPocket as costOf, outOfPocketTotals } from "./status";
import { choices, normKey } from "./report";

export type InsightScope = Group | "all";
export const INSIGHT_MONTHS = [3, 6, 12, 24] as const;
export type InsightMonths = (typeof INSIGHT_MONTHS)[number];

export interface GroupShare { group: Group; paid: Cents; outOfPocket: Cents; count: number }
export interface MonthBar { month: string; total: Cents; byGroup: Record<Group, Cents>; /** Mean of this month and the two before it. */ average: Cents }
export interface TopLine { key: string; label: string; paid: Cents; count: number }
export interface SourceStat {
  source: Source;
  lines: number;
  expected: Cents;
  received: Cents;
  refused: Cents;
  /** Received over expected, 0..1, or null when nothing was expected. */
  rate: number | null;
  /** Days from the expense (or the return / the sending of the claim) to the money, over the lines already paid. */
  medianDays: number | null;
  averageDays: number | null;
  /** Lines that came back after the expected date. */
  late: number;
  paidLines: number;
}
export interface HeatDay { date: Ymd; paid: Cents; /** 0 (nothing) to 4 (busiest). */ level: 0 | 1 | 2 | 3 | 4 }

export interface Insights {
  scope: InsightScope;
  months: number;
  from: Ymd;
  to: Ymd;
  count: number;
  paid: Cents;
  received: Cents;
  outOfPocket: Cents;
  /** Out-of-pocket of the expenses dated after today, which none of these figures count. */
  upcoming: Cents;
  averagePerMonth: Cents;
  averageExpense: Cents;
  /** Expense with the largest amount. */
  biggest: Claim[];
  byGroup: GroupShare[];
  monthly: MonthBar[];
  /** The latest month so far, against the same days of the average of the months before it, and projected to the month's end. */
  pace: { paid: Cents; projected: Cents; usual: Cents; change: number | null; day: number; days: number } | null;
  /** Monday-first totals of what was paid per weekday, with the number of expenses. */
  weekday: { paid: Cents; count: number }[];
  /** The last 26 weeks, Monday-first columns of 7 days, oldest week first; days after today are left out. */
  heat: { weeks: HeatDay[][]; max: Cents; from: Ymd };
  top: { store: TopLine[]; practitioner: TopLine[]; subcategory: TopLine[]; beneficiary: TopLine[]; project: TopLine[] };
  sources: SourceStat[];
}

const counted = (c: Claim, today: Ymd) => !c.cancelled && !isUpcoming(c, today);
const zeroGroups = (): Record<Group, Cents> => Object.fromEntries(GROUPS.map((g) => [g, 0])) as Record<Group, Cents>;

/** Weekday of a "YYYY-MM-DD" date, 0 = Monday. */
export function weekdayIndex(date: Ymd): number {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}

function topOf(claims: Claim[], pick: (c: Claim) => string, limit: number): TopLine[] {
  const labels = new Map(choices(claims.map((c) => ({ text: pick(c), mod: c.mod }))).map((ch) => [ch.key, ch.label]));
  const by = new Map<string, TopLine>();
  for (const c of claims) {
    const key = normKey(pick(c));
    if (!key) continue; // what has no name is not a category worth ranking
    const line = by.get(key) ?? { key, label: labels.get(key) ?? key, paid: 0, count: 0 };
    line.paid += c.amount;
    line.count++;
    by.set(key, line);
  }
  return [...by.values()].sort((a, b) => b.paid - a.paid || a.label.localeCompare(b.label)).slice(0, limit);
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : Math.round((s[mid - 1]! + s[mid]!) / 2);
}

/** Heat level of a day: quartiles of the busiest day, so that one huge expense does not flatten the rest. */
function levelOf(paid: Cents, max: Cents): HeatDay["level"] {
  if (paid <= 0 || max <= 0) return 0;
  const r = paid / max;
  return r > 0.75 ? 4 : r > 0.5 ? 3 : r > 0.25 ? 2 : 1;
}

export function insights(all: Claim[], scope: InsightScope, months: number, today: Ymd): Insights {
  const inScope = all.filter((c) => counted(c, today) && (scope === "all" || groupOf(c.category) === scope));
  const upcoming = outOfPocketTotals(all.filter((c) => scope === "all" || groupOf(c.category) === scope), today).upcoming;
  const from = startOfMonth(addMonths(today, -(months - 1)));
  const claims = inScope.filter((c) => c.date >= from);

  let paid = 0, received = 0, outOfPocket = 0;
  const groups = new Map<Group, GroupShare>();
  for (const c of claims) {
    paid += c.amount;
    received += claimReceived(c);
    const cost = costOf(c, today);
    outOfPocket += cost;
    const g = groupOf(c.category);
    const s = groups.get(g) ?? { group: g, paid: 0, outOfPocket: 0, count: 0 };
    s.paid += c.amount; s.outOfPocket += cost; s.count++;
    groups.set(g, s);
  }

  // Month by month, empty months included.
  const bars: MonthBar[] = [];
  for (let i = 0; i < months; i++) {
    const month = addMonths(from, i).slice(0, 7);
    bars.push({ month, total: 0, byGroup: zeroGroups(), average: 0 });
  }
  const byMonth = new Map(bars.map((b) => [b.month, b]));
  for (const c of claims) {
    const b = byMonth.get(c.date.slice(0, 7));
    if (!b) continue;
    b.total += c.amount;
    b.byGroup[groupOf(c.category)] += c.amount;
  }
  // The first month with an expense in this scope: earlier months are not "zero months", they are before the story began.
  const firstMonth = inScope.reduce((m, c) => (c.date.slice(0, 7) < m ? c.date.slice(0, 7) : m), today.slice(0, 7));
  const monthTotal = new Map<string, Cents>();
  for (const c of inScope) monthTotal.set(c.date.slice(0, 7), (monthTotal.get(c.date.slice(0, 7)) ?? 0) + c.amount);
  bars.forEach((b) => {
    // Three months ending here, using the months before the period too, but never those before the first expense.
    const window = [0, 1, 2].map((k) => addMonths(`${b.month}-01`, -k).slice(0, 7)).filter((m) => m >= firstMonth);
    b.average = window.length ? Math.round(window.reduce((s, m) => s + (monthTotal.get(m) ?? 0), 0) / window.length) : 0;
  });
  const activeBars = bars.filter((b) => b.month >= firstMonth);

  // Pace of the current month against what the earlier months of the period usually reach by the same day.
  let pace: Insights["pace"] = null;
  const current = bars[bars.length - 1];
  const before = activeBars.slice(0, -1);
  if (current && before.length && current.month >= firstMonth) {
    const day = Number(today.slice(8, 10));
    const days = Number(endOfMonth(today).slice(8, 10));
    const usualTotal = before.reduce((s, b) => s + b.total, 0) / before.length;
    // What the earlier months had reached by that day, to compare like with like.
    let usualToDate = 0;
    for (const c of claims) {
      const m = c.date.slice(0, 7);
      if (m !== current.month && m >= firstMonth && Number(c.date.slice(8, 10)) <= day) usualToDate += c.amount;
    }
    usualToDate = Math.round(usualToDate / before.length);
    pace = {
      paid: current.total,
      // What is paid so far, plus what the earlier months usually add after this day (never less than what is paid).
      projected: current.total + Math.max(0, Math.round(usualTotal) - usualToDate),
      usual: Math.round(usualTotal),
      change: usualToDate > 0 ? Math.max(-999, Math.min(999, Math.round(((current.total - usualToDate) / usualToDate) * 100))) : null,
      day, days,
    };
  }

  const weekday = Array.from({ length: 7 }, () => ({ paid: 0, count: 0 }));
  for (const c of claims) { const w = weekday[weekdayIndex(c.date)]!; w.paid += c.amount; w.count++; }

  // Heat map: 26 weeks, Monday first, ending with the week of today.
  const lastMonday = addDays(today, -weekdayIndex(today));
  const heatFrom = addDays(lastMonday, -25 * 7);
  const perDay = new Map<Ymd, Cents>();
  for (const c of inScope) if (c.date >= heatFrom) perDay.set(c.date, (perDay.get(c.date) ?? 0) + c.amount);
  const maxDay = Math.max(0, ...perDay.values());
  const weeks: HeatDay[][] = [];
  for (let w = 0; w < 26; w++) {
    const week: HeatDay[] = [];
    for (let d = 0; d < 7; d++) {
      const date = addDays(heatFrom, w * 7 + d);
      if (date > today) continue;
      const p = perDay.get(date) ?? 0;
      week.push({ date, paid: p, level: levelOf(p, maxDay) });
    }
    weeks.push(week);
  }

  // Refunds: how much came back and how fast, per source.
  const sources: SourceStat[] = SOURCES.map((source) => {
    let lines = 0, expected = 0, got = 0, refused = 0, late = 0;
    const days: number[] = [];
    for (const c of claims) {
      for (const i of c.items) {
        if (i.source !== source) continue;
        lines++;
        // A line left without an expected amount but paid counts for what was paid.
        expected += i.refused ? i.expected : Math.max(i.expected, i.received ?? 0);
        got += i.received ?? 0;
        if (i.refused) refused += i.expected;
        if (i.received != null && i.receivedDate) {
          // The clock starts when the money could start to come: the return, the sending of the claim, or the expense.
          // (a payment that came before the claim was sent did not wait for it.)
          const start = c.returnedDate || (c.sentDate && c.sentDate <= i.receivedDate ? c.sentDate : c.date);
          days.push(Math.max(0, daysBetween(start, i.receivedDate)));
          if (i.due && i.receivedDate > i.due) late++;
        }
      }
    }
    return {
      source, lines, expected, received: got, refused,
      rate: expected > 0 ? got / expected : null,
      medianDays: median(days),
      averageDays: days.length ? Math.round(days.reduce((s, d) => s + d, 0) / days.length) : null,
      late, paidLines: days.length,
    };
  }).filter((s) => s.lines > 0);

  return {
    scope, months, from, to: today,
    count: claims.length, paid, received, outOfPocket, upcoming,
    averagePerMonth: Math.round(paid / Math.max(1, activeBars.length)),
    averageExpense: claims.length ? Math.round(paid / claims.length) : 0,
    biggest: [...claims].sort((a, b) => b.amount - a.amount || a.date.localeCompare(b.date)).slice(0, 5),
    byGroup: [...groups.values()].sort((a, b) => b.paid - a.paid),
    monthly: bars,
    pace,
    weekday,
    heat: { weeks, max: maxDay, from: heatFrom },
    top: {
      store: topOf(claims.filter((c) => groupOf(c.category) === "shopping"), (c) => c.store, 8),
      practitioner: topOf(claims.filter((c) => groupOf(c.category) === "health"), (c) => c.practitioner, 8),
      subcategory: topOf(claims.filter((c) => groupOf(c.category) !== "health"), (c) => c.subcategory, 8),
      beneficiary: topOf(claims, (c) => c.beneficiary, 8),
      project: topOf(claims, (c) => c.project, 8),
    },
    sources,
  };
}
