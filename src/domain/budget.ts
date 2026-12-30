/**
 * Budgets: a monthly limit per family (or for everything), or a limit for a whole campaign / trip.
 * Pure functions: nothing here touches the DOM or the storage.
 *
 * What counts is the out-of-pocket cost: paid − refunds received − refunds still expected, never
 * below zero for one expense (so an over-refunded expense does not lower the budget's total).
 * Elsewhere "Out-of-pocket" is not capped per expense. Cancelled expenses are ignored.
 */
import type { Budget, Cents, Claim, Doc, Timestamp, Ymd } from "./types";
import { GROUPS, groupOf } from "./types";
import { claimReceived, claimRemaining } from "./status";
import { normKey } from "./normKey";
import { MAX_BUDGET } from "./money";
import { newId } from "./actions";

/** A budget is "near" its limit from this share of it (and "over" beyond it). */
export const NEAR_RATIO = 0.8;

export type BudgetLevel = "ok" | "near" | "over";

export interface BudgetStatus {
  budget: Budget;
  /** Out-of-pocket cost counted against the limit. */
  spent: Cents;
  limit: Cents;
  /** spent / limit (1 = the limit is reached). */
  ratio: number;
  level: BudgetLevel;
  /** "YYYY-MM" for a monthly budget (the current month), "" for a campaign / trip. */
  month: string;
  /** Number of expenses counted. */
  count: number;
}

/** What one expense costs once its refunds are taken into account. */
export function costOf(c: Claim, today: Ymd): Cents {
  return Math.max(0, c.amount - claimReceived(c) - claimRemaining(c, today));
}

function counts(b: Budget, c: Claim, month: string): boolean {
  if (c.cancelled) return false;
  if (b.kind === "monthly") return c.date.slice(0, 7) === month && (b.scope === "all" || groupOf(c.category) === b.scope);
  return !!c.project.trim() && normKey(c.project) === normKey(b.scope);
}

export function budgetStatus(b: Budget, claims: Claim[], today: Ymd): BudgetStatus {
  const month = b.kind === "monthly" ? today.slice(0, 7) : "";
  let spent = 0, count = 0;
  for (const c of claims) {
    if (!counts(b, c, month)) continue;
    spent += costOf(c, today);
    count++;
  }
  const ratio = b.amount > 0 ? spent / b.amount : 0;
  const level: BudgetLevel = spent > b.amount ? "over" : ratio >= NEAR_RATIO ? "near" : "ok";
  return { budget: b, spent, limit: b.amount, ratio, level, month, count };
}

const LEVEL_ORDER: Record<BudgetLevel, number> = { over: 0, near: 1, ok: 2 };

/** Every budget with its figures: over the limit first, then close to it, then by how much is used. */
export function budgetStatuses(claims: Claim[], budgets: Budget[], today: Ymd): BudgetStatus[] {
  return budgets
    .map((b) => budgetStatus(b, claims, today))
    .sort((x, y) => LEVEL_ORDER[x.level] - LEVEL_ORDER[y.level] || y.ratio - x.ratio || x.budget.scope.localeCompare(y.budget.scope));
}

/** The ones worth an alert. */
export const budgetAlerts = (statuses: BudgetStatus[]): BudgetStatus[] => statuses.filter((s) => s.level !== "ok");

export interface BudgetInput {
  /** Set when editing: that budget is changed (even its campaign name); without it, the one covering the same scope is changed, or a new one is added. */
  id?: string;
  kind: Budget["kind"];
  /** monthly: a family id or "all"; project: the campaign / trip name. */
  scope: string;
  amount: Cents;
}

const keyOf = (b: { kind: Budget["kind"]; scope: string }) => `${b.kind}:${b.kind === "project" ? normKey(b.scope) : b.scope}`;

function check(input: BudgetInput): BudgetInput {
  const scope = input.scope.replace(/\s+/g, " ").trim();
  if (!Number.isInteger(input.amount) || input.amount <= 0 || input.amount > MAX_BUDGET) throw new Error("The limit must be above zero and reasonable");
  if (!scope) throw new Error("A scope is required");
  if (input.kind === "monthly" && scope !== "all" && !(GROUPS as readonly string[]).includes(scope)) throw new Error("Unknown family");
  return { id: input.id, kind: input.kind, scope, amount: input.amount };
}

/** Adds a budget, or changes one: the one with `input.id`, else the one that already covers the same family / campaign (there is one per scope). */
export function saveBudget(doc: Doc, input: BudgetInput, now: Timestamp): Doc {
  const clean = check(input);
  const budgets = doc.budgets ?? [];
  const byId = clean.id ? budgets.find((b) => b.id === clean.id) : undefined;
  const target = byId ?? budgets.find((b) => keyOf(b) === keyOf(clean));
  // Renaming onto a campaign that already has its own budget would silently replace that one.
  const clash = budgets.find((b) => b.id !== target?.id && keyOf(b) === keyOf(clean));
  if (clash) throw new Error("A budget already covers this family or campaign");
  const next: Budget = target
    ? { ...target, kind: target.kind, scope: clean.kind === "project" ? clean.scope : target.scope, amount: clean.amount, mod: Math.max(now, target.mod + 1) }
    : { id: newId(), kind: clean.kind, scope: clean.scope, amount: clean.amount, mod: now };
  return { ...doc, budgets: target ? budgets.map((b) => (b.id === target.id ? next : b)) : [...budgets, next] };
}

/** Removes a budget for good; the deletion is remembered so that merging an old copy does not bring it back. */
export function deleteBudget(doc: Doc, id: string, now: Timestamp): Doc {
  const b = (doc.budgets ?? []).find((x) => x.id === id);
  if (!b) return doc;
  return { ...doc, budgets: (doc.budgets ?? []).filter((x) => x.id !== id), deleted: { ...doc.deleted, [id]: Math.max(now, b.mod + 1) } };
}
