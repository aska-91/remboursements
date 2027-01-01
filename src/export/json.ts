import type { Doc } from "../domain/types";
import { formatVersion, oddDates, readDoc } from "../domain/data";

/** Full backup: everything needed to restore, including deletion records. */
export function buildBackup(doc: Doc, now: number, demo = false): string {
  return JSON.stringify(
    { version: formatVersion(doc.claims), app: "refund-tracker", ...(demo ? { demo: true } : {}), exportedAt: new Date(now).toISOString(), claims: doc.claims, budgets: doc.budgets ?? [], recurring: doc.recurring ?? [], deleted: doc.deleted },
    null,
    1,
  );
}

/** When a backup file was exported (milliseconds), or null (prototype files have no such date, nor does garbage). */
export function backupExportedAt(text: string): number | null {
  try {
    const raw = JSON.parse(text.replace(/^\uFEFF/, "")) as { exportedAt?: unknown } | null;
    const t = typeof raw?.exportedAt === "string" ? Date.parse(raw.exportedAt) : NaN;
    return Number.isFinite(t) && t > 0 ? t : null;
  } catch {
    return null;
  }
}

/** True for a backup exported from the demo (sample data): it must not be mixed into real data. */
export function isDemoBackup(text: string): boolean {
  try {
    const raw = JSON.parse(text.replace(/^\uFEFF/, "")) as { demo?: unknown } | null;
    return !!raw && typeof raw === "object" && raw.demo === true;
  } catch {
    return false;
  }
}

/** The expenses of a backup with an impossible date (see oddDates). */
export function backupOddDates(text: string): string[] {
  try {
    return oddDates(JSON.parse(text.replace(/^\uFEFF/, "")));
  } catch {
    return [];
  }
}

/** Parses a backup file (this app's or the prototype's). Throws if it is not one. `now`: when it is merged, if known (see domain/clock.ts). */
export function parseBackup(text: string, today: string, now = Date.now()): Doc {
  let raw: unknown;
  try {
    raw = JSON.parse(text.replace(/^﻿/, ""));
  } catch {
    throw new Error("Not JSON");
  }
  return readDoc(raw, today, now);
}
