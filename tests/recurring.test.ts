import { describe, expect, it } from "vitest";
import { mergeDocs, normalizeRecurring, readDoc } from "../src/domain/data";
import { backupReminder } from "../src/domain/reminder";
import {
  claimIdFor, deleteRecurring, dueOccurrences, generateDue, isGenerated, nextOccurrence, occurrences, recurringIdOf, saveRecurring, setRecurringPaused,
  type RecurringInput,
} from "../src/domain/recurring";
import { setLang } from "../src/domain/locale";
import type { Doc, Recurring } from "../src/domain/types";
import { claim, NOW, TODAY } from "./fixtures";

const rec = (p: Partial<Recurring> = {}): Recurring => ({
  id: "r1", label: "Mutuelle", category: "insurance", subcategory: "", beneficiary: "", project: "", amount: 4500, frequency: "monthly",
  start: "2026-03-31", end: "", paused: false, mod: 1, ...p,
});
const doc = (recurring: Recurring[] = [], claims: Doc["claims"] = [], deleted: Doc["deleted"] = {}): Doc => ({ version: 3, claims, budgets: [], recurring, deleted });
const input = (p: Partial<RecurringInput> = {}): RecurringInput => ({
  label: "Netflix", category: "other", subcategory: "Subscriptions", beneficiary: "", project: "", amount: 1399, frequency: "monthly", start: "2026-01-15", end: "", ...p,
});

describe("dates of a recurring expense", () => {
  it("monthly keeps the day, shortened in short months, and does not drift", () => {
    expect(occurrences(rec(), "2026-07-01")).toEqual(["2026-03-31", "2026-04-30", "2026-05-31", "2026-06-30"]);
    expect(occurrences(rec({ start: "2024-01-31" }), "2024-03-31")).toEqual(["2024-01-31", "2024-02-29", "2024-03-31"]);
  });
  it("weekly, quarterly and yearly", () => {
    expect(occurrences(rec({ frequency: "weekly", start: "2026-06-01" }), "2026-06-22")).toEqual(["2026-06-01", "2026-06-08", "2026-06-15", "2026-06-22"]);
    expect(occurrences(rec({ frequency: "quarterly", start: "2026-01-10" }), "2026-12-31")).toEqual(["2026-01-10", "2026-04-10", "2026-07-10", "2026-10-10"]);
    expect(occurrences(rec({ frequency: "yearly", start: "2024-02-29" }), "2027-12-31")).toEqual(["2024-02-29", "2025-02-28", "2026-02-28", "2027-02-28"]);
  });
  it("stops at the end date and never goes past today", () => {
    expect(occurrences(rec({ start: "2026-01-05", end: "2026-03-05" }), "2026-12-31")).toEqual(["2026-01-05", "2026-02-05", "2026-03-05"]);
    expect(occurrences(rec({ start: "2026-07-01" }), TODAY)).toEqual([]);
  });
  it("finds the next date, or none once ended", () => {
    expect(nextOccurrence(rec({ start: "2026-01-20" }), TODAY)).toBe("2026-06-20");
    expect(nextOccurrence(rec({ start: "2026-01-15" }), TODAY)).toBe("2026-06-15"); // today counts
    expect(nextOccurrence(rec({ start: "2026-01-20", end: "2026-03-20" }), TODAY)).toBe("");
  });
});

describe("creating the expenses", () => {
  it("creates the missing ones, with fixed ids, the model's fields and a journal entry", () => {
    setLang("en");
    const out = generateDue(doc([rec({ start: "2026-04-10", beneficiary: "Anna", subcategory: "Cover" })]), TODAY, NOW);
    expect(out.claims.map((c) => c.id)).toEqual(["rec:r1:2026-04-10", "rec:r1:2026-05-10", "rec:r1:2026-06-10"]);
    const c = out.claims[2]!;
    expect(c).toMatchObject({ date: "2026-06-10", label: "Mutuelle", category: "insurance", amount: 4500, beneficiary: "Anna", archived: false, cancelled: false });
    expect(c.items).toEqual([]);
    expect(c.log.map((l) => l.text)).toEqual(["Expense created: €45.00 advanced", 'Created automatically by the recurring expense "Mutuelle"']);
    expect(isGenerated(c)).toBe(true);
    expect(recurringIdOf(c.id)).toBe("r1");
    expect(recurringIdOf("some-uuid")).toBe("");
  });
  it("does nothing, and returns the same object, when everything exists", () => {
    const once = generateDue(doc([rec()]), TODAY, NOW);
    expect(generateDue(once, TODAY, NOW + 1)).toBe(once);
  });
  it("never recreates an expense that was archived, cancelled, or deleted for good", () => {
    const base = doc([rec({ start: "2026-05-10" })]);
    const gone = { ...base, deleted: { [claimIdFor(base.recurring![0]!, "2026-05-10")]: NOW } };
    expect(dueOccurrences(gone, TODAY).map((d) => d.date)).toEqual(["2026-06-10"]);
    const archived = doc(base.recurring, [claim({ id: "rec:r1:2026-05-10", archived: true }), claim({ id: "rec:r1:2026-06-10", cancelled: true })]);
    expect(dueOccurrences(archived, TODAY)).toEqual([]);
  });
  it("skips a paused model, and resumes where it left off", () => {
    const paused = doc([rec({ start: "2026-05-10", paused: true })]);
    expect(generateDue(paused, TODAY, NOW)).toBe(paused);
    const back = setRecurringPaused(paused, "r1", false, NOW);
    expect(generateDue(back, TODAY, NOW).claims).toHaveLength(2);
  });
  it("health types get their usual refund lines; other types none", () => {
    const out = generateDue(doc([rec({ id: "g", category: "gp", start: TODAY })]), TODAY, NOW);
    expect(out.claims[0]!.items.map((i) => i.source)).toEqual(["social_security", "mutuelle"]);
  });
  it("caps one run, the oldest first, and the next run continues", () => {
    let d = doc([rec({ frequency: "weekly", start: "2022-01-03" })]);
    d = generateDue(d, TODAY, NOW);
    expect(d.claims).toHaveLength(120);
    d = generateDue(d, TODAY, NOW);
    expect(d.claims.length).toBeGreaterThan(120);
  });
  it("two windows creating the same occurrence merge into one, and a later deletion is not undone by a stale window", () => {
    const a = generateDue(doc([rec({ start: "2026-06-10" })]), TODAY, NOW);
    const b = generateDue(doc([rec({ start: "2026-06-10" })]), TODAY, NOW + 5000);
    expect(mergeDocs(a, b).claims).toHaveLength(1);
    // The user deletes it for good in window A; a stale window B creates it again.
    const id = "rec:r1:2026-06-10";
    const deletedLater = { ...a, claims: [], deleted: { [id]: NOW + 10_000 } };
    expect(mergeDocs(deletedLater, b).claims).toEqual([]);
  });
  it("a change made by hand to a created expense wins over the automatic copy", () => {
    const a = generateDue(doc([rec({ start: "2026-06-10" })]), TODAY, NOW);
    const edited = { ...a, claims: a.claims.map((c) => ({ ...c, amount: 5000, mod: NOW + 1 })) };
    expect(mergeDocs(a, edited).claims[0]!.amount).toBe(5000);
    expect(mergeDocs(edited, a).claims[0]!.amount).toBe(5000);
  });
});

describe("editing models", () => {
  it("adds, edits (keeping the id and the paused state) and checks the input", () => {
    let d = saveRecurring(doc(), input(), 100);
    const id = d.recurring![0]!.id;
    d = setRecurringPaused(d, id, true, 150);
    d = saveRecurring(d, input({ id, amount: 1499, label: "  Netflix   HD " }), 200);
    expect(d.recurring).toHaveLength(1);
    expect(d.recurring![0]).toMatchObject({ id, amount: 1499, label: "Netflix HD", paused: true });
    expect(d.recurring![0]!.mod).toBeGreaterThan(150);
    for (const bad of [input({ label: " " }), input({ amount: 0 }), input({ amount: 1.5 }), input({ amount: 2e9 }), input({ start: "2026-02-31" }), input({ start: "1900-01-01" }),
      input({ end: "2025-12-31" }), input({ category: "item_return" }), input({ frequency: "daily" as never })]) {
      expect(() => saveRecurring(doc(), bad, 1)).toThrow();
    }
  });
  it("deleting removes the model for good but keeps the expenses it created", () => {
    const made = generateDue(doc([rec({ start: "2026-06-10" })]), TODAY, NOW);
    const d = deleteRecurring(made, "r1", NOW + 1);
    expect(d.recurring).toEqual([]);
    expect(d.claims).toHaveLength(1);
    expect(d.deleted.r1).toBeGreaterThan(1);
    expect(mergeDocs(d, doc([rec()])).recurring).toEqual([]); // an old copy does not bring it back
    expect(mergeDocs(d, doc([rec({ mod: NOW + 99 })])).recurring).toHaveLength(1); // a newer edit does
  });
});

describe("reading and merging", () => {
  it("keeps the newest version of a model", () => {
    const m = mergeDocs(doc([rec({ amount: 1, mod: 1 })]), doc([rec({ amount: 2, mod: 2 })]));
    expect(m.recurring).toEqual([expect.objectContaining({ amount: 2 })]);
  });
  it("skips unusable entries and tidies the rest", () => {
    const out = normalizeRecurring([
      { id: "a", label: "Ok", category: "other", frequency: "yearly", amount: 100.4, start: "2026-01-01", end: "2025-01-01", paused: "yes", mod: 3 },
      { id: "b", label: "Return", category: "item_return", frequency: "monthly", amount: 100, start: "2026-01-01" },
      { id: "c", label: "No date", category: "other", frequency: "monthly", amount: 100, start: "nope" },
      { id: "d", label: "Daily", category: "other", frequency: "daily", amount: 100, start: "2026-01-01" },
      { id: "e", label: "Huge", category: "other", frequency: "monthly", amount: 1e300, start: "2026-01-01" },
      null, 5,
    ]);
    expect(out).toEqual([{ id: "a", label: "Ok", category: "other", frequency: "yearly", amount: 100, start: "2026-01-01", end: "", subcategory: "", beneficiary: "", project: "", paused: false, mod: 3 }]);
  });
  it("older files without the list still read", () => {
    expect(readDoc({ version: 3, claims: [] }, TODAY).recurring).toEqual([]);
  });
  it("a new or edited model counts as an unsaved change for the backup reminder, and so does an expense created automatically", () => {
    const base = { claims: [claim({ mod: 1000 })], backup: { lastBackupAt: 5000, snoozeUntil: null }, autosaveActive: false, demo: false, now: Date.UTC(2026, 5, 30) };
    expect(backupReminder(base)).toBeNull();
    expect(backupReminder({ ...base, recurring: [{ mod: Date.UTC(2026, 5, 1) }] })).not.toBeNull();
    const auto = claim({ mod: 1000, log: [{ t: 1000, text: "x" }, { t: Date.UTC(2026, 5, 1), text: "auto" }] });
    expect(backupReminder({ ...base, claims: [auto] })).not.toBeNull();
  });
});
