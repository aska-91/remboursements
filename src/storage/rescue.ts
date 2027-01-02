import { formatVersion } from "../domain/data";
import { openDatabase } from "./indexedDb";

/**
 * What is stored, exactly as it is, without any interpretation: for when the app cannot show the data
 * (a damaged record, a bug) and the person wants a copy before anything else happens.
 */
export async function rawDump(): Promise<string> {
  const db = await openDatabase();
  try {
    const claims = await db.getAll("claims");
    // Laid out like a backup file (everything at the root), so the file can be imported back.
    const [deleted, budgets, recurring] = await Promise.all(["deleted", "budgets", "recurring"].map((k) => db.get("meta", k)));
    return JSON.stringify({ version: formatVersion({ claims, budgets, recurring }), app: "refund-tracker", raw: true, exportedAt: new Date().toISOString(), claims, budgets: budgets ?? [], recurring: recurring ?? [], deleted: deleted ?? {} }, null, 2);
  } finally {
    db.close();
  }
}
