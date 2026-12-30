import { openDatabase } from "./indexedDb";

/**
 * What is stored, exactly as it is, without any interpretation: for when the app cannot show the data
 * (a damaged record, a bug) and the person wants a copy before anything else happens.
 */
export async function rawDump(): Promise<string> {
  const db = await openDatabase();
  try {
    const claims = await db.getAll("claims");
    const meta: Record<string, unknown> = {};
    for (const k of ["deleted", "budgets", "recurring"]) meta[k] = await db.get("meta", k);
    return JSON.stringify({ version: 3, app: "refund-tracker", raw: true, exportedAt: new Date().toISOString(), claims, meta }, null, 2);
  } finally {
    db.close();
  }
}
