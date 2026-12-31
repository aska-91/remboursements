/**
 * The live view of a family (or of everything): this month's spending so far, compared with the same days of
 * last month, the monthly budget if there is one, a day-by-day running total, a breakdown and the latest
 * expenses; plus the quick entry of an everyday expense. Pure functions.
 */
import type { Budget, Cents, Claim, Group, Timestamp, Ymd } from "./types";
import { groupOf } from "./types";
import type { BudgetStatus } from "./budget";
import { budgetStatus } from "./budget";
import { isUpcoming, outOfPocket as costOf } from "./status";
import { addMonths, endOfMonth } from "./dates";
import { createClaim } from "./actions";
import { MAX_BUDGET } from "./money";
import { normKey } from "./normKey";

export type LiveScope = Group | "all";

export interface BreakdownLine {
  key: string;
  /** Display text; for the health family it is the category code (translated by the screen). */
  label: string;
  /** True when `label` is a category code rather than free text. */
  isCategory: boolean;
  amount: Cents;
  count: number;
}

export interface DayPoint {
  day: number;
  /** Running total this month up to this day; null after today. */
  current: Cents | null;
  /** Running total of the previous month up to this day; null past its last day. */
  previous: Cents | null;
}

export interface LiveSummary {
  scope: LiveScope;
  month: string;
  previousMonth: string;
  /** Paid this month so far (cancelled expenses ignored). */
  paid: Cents;
  /** What stays at your expense (paid minus refunds received or expected). */
  outOfPocket: Cents;
  count: number;
  /** Out-of-pocket of the expenses dated later this month, which the budget and the totals of the other screens count and the figures above do not. */
  upcoming: Cents;
  /** Paid in the previous month over the same days, and over the whole month. */
  previousToDate: Cents;
  previousTotal: Cents;
  /** Percentage change against the same days of last month; null when last month had nothing to compare to. */
  changePercent: number | null;
  budget: BudgetStatus | null;
  breakdown: BreakdownLine[];
  days: DayPoint[];
  recent: Claim[];
}

const dayOf = (d: Ymd) => Number(d.slice(8));

/** Change in percent: never "0" when the amounts differ, never below -99 when something was paid, capped at 999. */
function changeOf(paid: Cents, before: Cents): number | null {
  if (before <= 0) return null;
  if (paid === before) return 0;
  const pct = Math.round(((paid - before) / before) * 100);
  if (pct === 0) return paid > before ? 1 : -1;
  if (pct <= -100 && paid > 0) return -99;
  return Math.min(999, pct);
}

export function liveSummary(claims: Claim[], budgets: Budget[], scope: LiveScope, today: Ymd): LiveSummary {
  const month = today.slice(0, 7);
  const prevStart = addMonths(today, -1);
  const previousMonth = prevStart.slice(0, 7);
  const todayDay = dayOf(today);
  const thisDays = dayOf(endOfMonth(today));
  const prevDays = dayOf(endOfMonth(prevStart));
  const mine = claims.filter((c) => !c.cancelled && (scope === "all" || groupOf(c.category) === scope));

  const cur = new Array<number>(thisDays + 1).fill(0);
  const prev = new Array<number>(prevDays + 1).fill(0);
  const lines = new Map<string, BreakdownLine & { mod: number }>();
  const inMonth: Claim[] = [];
  let outOfPocket = 0;
  let upcoming = 0;
  for (const c of mine) {
    const m = c.date.slice(0, 7);
    if (m === previousMonth) prev[dayOf(c.date)]! += c.amount;
    if (m === month && isUpcoming(c, today)) upcoming += costOf(c, today);
    if (m !== month || isUpcoming(c, today)) continue;
    cur[dayOf(c.date)]! += c.amount;
    inMonth.push(c);
    outOfPocket += costOf(c, today);
    const health = groupOf(c.category) === "health";
    const key = health ? `cat:${c.category}` : `sub:${normKey(c.subcategory)}`;
    const label = health ? c.category : c.subcategory.trim();
    const line = lines.get(key) ?? { key, label, isCategory: health, amount: 0, count: 0, mod: c.mod };
    line.amount += c.amount;
    line.count++;
    // The spelling of the most recently modified expense; on a tie the alphabetically first, so the order of the list never matters.
    if (c.mod > line.mod || (c.mod === line.mod && label < line.label)) { line.mod = c.mod; line.label = label; }
    lines.set(key, line);
  }

  let runCur = 0;
  let runPrev = 0;
  let previousToDate = 0;
  const days: DayPoint[] = [];
  for (let d = 1; d <= Math.max(thisDays, prevDays); d++) {
    if (d <= thisDays && d <= todayDay) runCur += cur[d]!;
    if (d <= prevDays) runPrev += prev[d]!;
    if (d === Math.min(todayDay, prevDays)) previousToDate = runPrev;
    days.push({ day: d, current: d <= thisDays && d <= todayDay ? runCur : null, previous: d <= prevDays ? runPrev : null });
  }
  const paid = runCur;
  const previousTotal = runPrev;
  const b = budgets.find((x) => x.kind === "monthly" && x.scope === scope);
  return {
    scope, month, previousMonth, paid, outOfPocket, count: inMonth.length, upcoming, previousToDate, previousTotal,
    changePercent: changeOf(paid, previousToDate),
    budget: b ? budgetStatus(b, claims, today) : null,
    breakdown: [...lines.values()].map(({ mod: _mod, ...l }) => l).sort((x, y) => y.amount - x.amount || x.label.localeCompare(y.label)),
    days,
    recent: [...inMonth].sort((x, y) => y.date.localeCompare(x.date) || y.mod - x.mod).slice(0, 5),
  };
}

// ---------- quick entry ----------

export interface QuickInput {
  /** Any family but health (care has types, practitioners and refund lines: use the full form). */
  group: Exclude<Group, "health">;
  amount: Cents;
  subcategory: string;
  /** Shown in the list; the screen offers the sub-category or the family when left empty. */
  label: string;
  beneficiary: string;
  date: Ymd;
}

/** A new everyday expense with nothing but what was typed: no refund line, not received, not sent. */
export function quickClaim(q: QuickInput, now: Timestamp): Claim {
  if (!Number.isInteger(q.amount) || q.amount <= 0 || q.amount > MAX_BUDGET) throw new Error("The amount must be above zero and reasonable");
  return createClaim(
    {
      date: q.date, label: q.label, category: q.group === "shopping" ? "purchase" : q.group, store: "", practitioner: "",
      subcategory: q.subcategory, beneficiary: q.beneficiary, project: "", amount: q.amount, ref: "", notes: "",
      returnBy: "", returnedDate: "", tracking: "", refundMode: "original_payment", needsRequest: false, claimBy: "", sentDate: "", items: [],
    },
    now,
  );
}
