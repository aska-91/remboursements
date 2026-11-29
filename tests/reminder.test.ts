import { describe, expect, it } from "vitest";
import { OLD_AFTER_DAYS, NEVER_AFTER_DAYS, SNOOZE_DAYS, backupReminder, type BackupState } from "../src/domain/reminder";
import { clearBackupState, markBackedUp, readBackupState, snoozeReminder } from "../src/storage/backupState";
import { claim } from "./fixtures";
import type { Claim } from "../src/domain/types";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 10, 29, 12);
const ago = (days: number) => NOW - days * DAY;
const none: BackupState = { lastBackupAt: null, snoozeUntil: null };
const run = (p: Partial<Parameters<typeof backupReminder>[0]>) =>
  backupReminder({ claims: [claim({ mod: ago(30), log: [{ t: ago(30), text: "x" }] })], backup: none, autosaveActive: false, demo: false, now: NOW, ...p });

describe("backup reminder", () => {
  it("never exported: only once the data is a week old", () => {
    const young = [claim({ mod: ago(NEVER_AFTER_DAYS - 1), log: [] })];
    const old = [claim({ mod: ago(NEVER_AFTER_DAYS), log: [] })];
    expect(run({ claims: young })).toBeNull();
    expect(run({ claims: old })).toEqual({ kind: "never", days: NEVER_AFTER_DAYS });
  });
  it("the age of the data is the oldest trace of it (creation journal included)", () => {
    const c = claim({ mod: ago(1), log: [{ t: ago(40), text: "created" }] });
    expect(run({ claims: [c] })).toEqual({ kind: "never", days: 40 });
  });
  it("exported before: reminds when the last backup is two weeks old and something changed since", () => {
    const changed = [claim({ mod: ago(3) })];
    expect(run({ claims: changed, backup: { lastBackupAt: ago(OLD_AFTER_DAYS - 1), snoozeUntil: null } })).toBeNull();
    expect(run({ claims: changed, backup: { lastBackupAt: ago(OLD_AFTER_DAYS), snoozeUntil: null } })).toEqual({ kind: "old", days: OLD_AFTER_DAYS });
  });
  it("exported before and nothing changed since: nothing to remind, however old the export", () => {
    expect(run({ claims: [claim({ mod: ago(100) })], backup: { lastBackupAt: ago(60), snoozeUntil: null } })).toBeNull();
  });
  it("no reminder without data, in the demo, or while the automatic file copy is active", () => {
    expect(run({ claims: [] })).toBeNull();
    expect(run({ demo: true })).toBeNull();
    expect(run({ autosaveActive: true })).toBeNull();
    expect(run({})).not.toBeNull();
  });
  it("'later' hides it for a week, then it comes back", () => {
    const backup = { lastBackupAt: null, snoozeUntil: NOW + SNOOZE_DAYS * DAY };
    expect(run({ backup })).toBeNull();
    expect(run({ backup, now: NOW + SNOOZE_DAYS * DAY })).not.toBeNull();
  });
  it("a date from the future (wrong clock) is not relied on: neither a backup date nor a snooze date", () => {
    const old = [claim({ mod: ago(30), log: [{ t: ago(30), text: "x" }] })];
    expect(run({ claims: old, backup: { lastBackupAt: NOW + 365 * DAY, snoozeUntil: null } })).toEqual({ kind: "never", days: 30 });
    expect(run({ claims: old, backup: { lastBackupAt: null, snoozeUntil: NOW + 365 * DAY } })).not.toBeNull();
  });
  it("a permanent deletion is a change too", () => {
    const c = [claim({ mod: ago(100) })];
    const backup = { lastBackupAt: ago(20), snoozeUntil: null };
    expect(run({ claims: c, backup })).toBeNull();
    expect(run({ claims: c, backup, deleted: { gone: ago(5) } })).toEqual({ kind: "old", days: 20 });
  });
  it("copes with a very long list of expenses", () => {
    const many = Array.from({ length: 300_000 }, () => ({ mod: ago(10), log: [] }) as unknown as Claim);
    expect(() => run({ claims: many })).not.toThrow();
    expect(run({ claims: many })).toEqual({ kind: "never", days: 10 });
  });
  it("ignores unknown timestamps (data taken over from the prototype has none)", () => {
    expect(run({ claims: [claim({ mod: 0, log: [] })] })).toBeNull();
  });
});

describe("where the reminder keeps its dates", () => {
  const memory = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  };
  it("remembers the last backup, snoozing, and forgets everything when erased", () => {
    const s = memory();
    expect(readBackupState(s)).toEqual(none);
    markBackedUp(NOW, s);
    expect(readBackupState(s).lastBackupAt).toBe(NOW);
    snoozeReminder(NOW, s);
    expect(readBackupState(s)).toEqual({ lastBackupAt: NOW, snoozeUntil: NOW + SNOOZE_DAYS * DAY });
    markBackedUp(NOW + 1, s); // a new backup ends the snooze
    expect(readBackupState(s)).toEqual({ lastBackupAt: NOW + 1, snoozeUntil: null });
    clearBackupState(s);
    expect(readBackupState(s)).toEqual(none);
  });
  it("copes with broken or missing storage", () => {
    const broken = { getItem: () => "{not json", setItem: () => { throw new Error("full"); }, removeItem: () => { throw new Error("no"); } };
    expect(readBackupState(broken)).toEqual(none);
    expect(() => markBackedUp(NOW, broken)).not.toThrow();
    expect(() => clearBackupState(broken)).not.toThrow();
    expect(readBackupState(undefined)).toEqual(none);
  });
});
