/**
 * History reports: which expenses of a family / type / store fall in a period,
 * what was paid upfront, what came back and what it really cost.
 */
import type { Category, Claim, Group, Ymd } from "./types";
import { GROUPS, HEALTH_CATEGORIES, groupOf } from "./types";
import { addMonths, addYears, endOfMonth, startOfMonth } from "./dates";
import { claimReceived, claimRemaining, claimStatus } from "./status";

/** "Decathlon", "decathlon " and "DÉCATHLON" are the same store. */
export function normKey(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}

export interface Totals {
  count: number;
  advanced: number;
  received: number;
  /** Still expected (pending, late, gaps). */
  remaining: number;
  /** Real cost = advanced − received − remaining (as everywhere in the app). */
  outOfPocket: number;
}

export function totalsOf(claims: Claim[], today: Ymd): Totals {
  let advanced = 0, received = 0, remaining = 0;
  for (const c of claims) {
    advanced += c.amount;
    received += claimReceived(c);
    remaining += claimRemaining(c, today);
  }
  return { count: claims.length, advanced, received, remaining, outOfPocket: advanced - received - remaining };
}

export interface ReportFilter {
  group: Group | "all";
  /** Health sub-category (only used when group is "health"). */
  category: Category | "all";
  /** Store key from `normKey` ("" = expenses without a store); only for shopping. */
  store: string | "all";
  /** Practitioner key from `normKey` ("" = none); only for health. */
  practitioner: string | "all";
  /** Sub-category key from `normKey` ("" = none); every family but health. */
  subcategory: string | "all";
  /** Beneficiary key from `normKey` ("" = none); every family. */
  beneficiary: string | "all";
  /** Inclusive bounds on the expense date; "" = no bound. */
  from: Ymd;
  to: Ymd;
}

export const ALL_FILTER: ReportFilter = { group: "all", category: "all", store: "all", practitioner: "all", subcategory: "all", beneficiary: "all", from: "", to: "" };

/** Cancelled expenses are not expenses any more: they are left out, as in the totals. */
export function reportClaims(claims: Claim[], f: ReportFilter): Claim[] {
  return claims.filter((c) => {
    if (c.cancelled) return false;
    const g = groupOf(c.category);
    if (f.group !== "all" && g !== f.group) return false;
    if (f.group === "health" && f.category !== "all" && c.category !== f.category) return false;
    if (f.group === "health" && f.practitioner !== "all" && normKey(c.practitioner) !== f.practitioner) return false;
    if (f.group === "shopping" && f.store !== "all" && normKey(c.store) !== f.store) return false;
    if (f.group !== "all" && f.group !== "health" && f.subcategory !== "all" && normKey(c.subcategory) !== f.subcategory) return false;
    if (f.beneficiary !== "all" && normKey(c.beneficiary) !== f.beneficiary) return false;
    if (f.from && c.date < f.from) return false;
    if (f.to && c.date > f.to) return false;
    return true;
  });
}

export interface Choice {
  key: string;
  /** Display spelling: the one used by the most recently modified expense. */
  label: string;
  count: number;
}

/** 0 for "Decathlon", 1 for "decathlon", 2 for "DECATHLON": a normal-looking spelling is preferred. */
function spellingRank(text: string): number {
  if (text === text.toUpperCase() && text !== text.toLowerCase()) return 2;
  if (text === text.toLowerCase() && text !== text.toUpperCase()) return 1;
  return 0;
}

/**
 * Which spelling to show for a name written in several ways: the one of the most recently modified
 * expense; on a tie a normal-looking one (not all capitals, not all lower case), then alphabetical,
 * so the choice never depends on the order of the list.
 */
function betterSpelling(candidate: { text: string; mod: number }, current: { label: string; mod: number }): boolean {
  if (candidate.mod !== current.mod) return candidate.mod > current.mod;
  const a = spellingRank(candidate.text);
  const b = spellingRank(current.label);
  return a !== b ? a < b : candidate.text < current.label;
}

function choices(values: { text: string; mod: number }[]): Choice[] {
  const map = new Map<string, Choice & { mod: number }>();
  for (const v of values) {
    const key = normKey(v.text);
    const cur = map.get(key);
    if (!cur) map.set(key, { key, label: v.text.trim(), count: 1, mod: v.mod });
    else {
      cur.count++;
      if (betterSpelling({ text: v.text.trim(), mod: v.mod }, cur)) { cur.label = v.text.trim(); cur.mod = v.mod; }
    }
  }
  return [...map.values()]
    .map(({ key, label, count }) => ({ key, label, count }))
    .sort((a, b) => (a.key === "" ? 1 : b.key === "" ? -1 : a.label.localeCompare(b.label)));
}

/** Stores used so far, for suggestions and filters ("" key = shopping expenses without a store). */
export function storeChoices(claims: Claim[]): Choice[] {
  return choices(claims.filter((c) => groupOf(c.category) === "shopping" && !c.cancelled).map((c) => ({ text: c.store, mod: c.mod })));
}

/** Practitioners used so far, for suggestions and filters ("" key = health expenses without one). */
export function practitionerChoices(claims: Claim[]): Choice[] {
  return choices(claims.filter((c) => groupOf(c.category) === "health" && !c.cancelled).map((c) => ({ text: c.practitioner, mod: c.mod })));
}

/** People the expenses were for, so far ("" key = none). */
export function beneficiaryChoices(claims: Claim[]): Choice[] {
  return choices(claims.filter((c) => !c.cancelled).map((c) => ({ text: c.beneficiary, mod: c.mod })));
}

/** Campaigns / trips used so far ("" key = none). */
export function projectChoices(claims: Claim[]): Choice[] {
  return choices(claims.filter((c) => !c.cancelled).map((c) => ({ text: c.project, mod: c.mod })));
}

/** Sub-categories used so far in the given families ("" key = none). */
export function subcategoryChoices(claims: Claim[], groups: Group[]): Choice[] {
  return choices(claims.filter((c) => groups.includes(groupOf(c.category)) && !c.cancelled).map((c) => ({ text: c.subcategory, mod: c.mod })));
}

export type Dimension = "group" | "category" | "store" | "practitioner" | "subcategory" | "beneficiary";

export interface BreakdownRow extends Totals {
  /** Group or category code, or normalised store / sub-category key. */
  key: string;
  /** Display text for stores and sub-categories (empty = none); the code for the others. */
  label: string;
}

export interface MonthGroup extends Totals {
  /** "YYYY-MM" */
  month: string;
  claims: Claim[];
}

export interface Breakdown {
  dimension: Dimension;
  rows: BreakdownRow[];
}

export interface Report {
  claims: Claim[];
  totals: Totals;
  /** The main breakdown (the first of `breakdowns`). */
  dimension: Dimension;
  breakdown: BreakdownRow[];
  /** Every breakdown that makes sense for the chosen family. */
  breakdowns: Breakdown[];
  months: MonthGroup[];
}

/** What the breakdowns split by, depending on the chosen family (the main one first). */
export function dimensionsFor(f: ReportFilter): Dimension[] {
  switch (f.group) {
    case "health": return ["category", "practitioner", "beneficiary"];
    case "shopping": return ["store", "subcategory", "beneficiary"];
    case "travel": return ["subcategory", "beneficiary"];
    case "family": return ["beneficiary", "subcategory"];
    case "groceries": case "other": return ["subcategory", "beneficiary"];
    default: return ["group", "beneficiary"];
  }
}

export function dimensionFor(f: ReportFilter): Dimension {
  return dimensionsFor(f)[0]!;
}

function breakdownOf(list: Claim[], dimension: Dimension, today: Ymd): BreakdownRow[] {
  const buckets = new Map<string, { label: string; claims: Claim[]; mod: number }>();
  for (const c of list) {
    const [key, text] =
      dimension === "group" ? [groupOf(c.category), groupOf(c.category)]
      : dimension === "category" ? [c.category, c.category]
      : dimension === "store" ? [normKey(c.store), c.store.trim()]
      : dimension === "practitioner" ? [normKey(c.practitioner), c.practitioner.trim()]
      : dimension === "beneficiary" ? [normKey(c.beneficiary), c.beneficiary.trim()]
      : [normKey(c.subcategory), c.subcategory.trim()];
    const b = buckets.get(key) ?? { label: text, claims: [], mod: 0 };
    b.claims.push(c);
    if (text && (!b.label || betterSpelling({ text, mod: c.mod }, b))) { b.label = text; b.mod = c.mod; }
    buckets.set(key, b);
  }
  return [...buckets.entries()]
    .map(([key, b]) => ({ key, label: b.label, ...totalsOf(b.claims, today) }))
    .sort((a, b) => b.advanced - a.advanced || a.label.localeCompare(b.label));
}

export function buildReport(claims: Claim[], f: ReportFilter, today: Ymd, newestFirst = true): Report {
  const list = reportClaims(claims, f).sort((a, b) => (newestFirst ? b.date.localeCompare(a.date) : a.date.localeCompare(b.date)) || a.label.localeCompare(b.label));
  const breakdowns = dimensionsFor(f).map((dimension) => ({ dimension, rows: breakdownOf(list, dimension, today) }));
  const dimension = breakdowns[0]!.dimension;
  const breakdown = breakdowns[0]!.rows;

  // Timeline: grouped by month, in the same order as the list.
  const months: MonthGroup[] = [];
  for (const c of list) {
    const month = c.date.slice(0, 7);
    let g = months.find((m) => m.month === month);
    if (!g) { g = { month, claims: [], count: 0, advanced: 0, received: 0, remaining: 0, outOfPocket: 0 }; months.push(g); }
    g.claims.push(c);
  }
  for (const g of months) Object.assign(g, totalsOf(g.claims, today));

  return { claims: list, totals: totalsOf(list, today), dimension, breakdown, breakdowns, months };
}

export const PERIOD_PRESETS = ["this_month", "last_month", "this_year", "last_year", "all"] as const;
export type PeriodPreset = (typeof PERIOD_PRESETS)[number];

/** Date range of a preset, relative to `today`. */
export function periodRange(preset: PeriodPreset, today: Ymd): { from: Ymd; to: Ymd } {
  switch (preset) {
    case "this_month": return { from: startOfMonth(today), to: endOfMonth(today) };
    case "last_month": { const m = addMonths(today, -1); return { from: startOfMonth(m), to: endOfMonth(m) }; }
    case "this_year": return { from: `${today.slice(0, 4)}-01-01`, to: `${today.slice(0, 4)}-12-31` };
    case "last_year": { const y = addYears(today, -1).slice(0, 4); return { from: `${y}-01-01`, to: `${y}-12-31` }; }
    case "all": return { from: "", to: "" };
  }
}

/** Status shown next to each expense in the timeline. */
export function statusOf(c: Claim, today: Ymd) {
  return claimStatus(c, today);
}

export { GROUPS, HEALTH_CATEGORIES };

export interface MonthPoint extends Totals {
  /** "YYYY-MM" */
  month: string;
}

export interface MonthlySeries {
  /** Oldest first, with the months without any expense filled in (all zero), so gaps show. */
  months: MonthPoint[];
  /** Only the latest months are kept when the history is longer than the limit. */
  truncated: boolean;
}

const EMPTY: Totals = { count: 0, advanced: 0, received: 0, remaining: 0, outOfPocket: 0 };

/** Month-by-month totals for the chart. */
export function monthlySeries(claims: Claim[], today: Ymd, maxMonths = 36): MonthlySeries {
  const byMonth = new Map<string, Claim[]>();
  for (const c of claims) {
    const m = c.date.slice(0, 7);
    (byMonth.get(m) ?? byMonth.set(m, []).get(m)!).push(c);
  }
  const keys = [...byMonth.keys()].sort();
  if (!keys.length) return { months: [], truncated: false };
  const months: MonthPoint[] = [];
  for (let m = `${keys[0]}-01`, guard = 0; m.slice(0, 7) <= keys[keys.length - 1]! && guard < 3000; m = addMonths(m, 1), guard++) {
    const month = m.slice(0, 7);
    const list = byMonth.get(month);
    months.push({ month, ...(list ? totalsOf(list, today) : EMPTY) });
  }
  return months.length > maxMonths ? { months: months.slice(-maxMonths), truncated: true } : { months, truncated: false };
}
