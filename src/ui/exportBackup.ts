import type { Doc, Ymd } from "../domain/types";
import { buildBackup } from "../export/json";
import { download } from "./download";
import { strings } from "./strings";

/** Downloads a full JSON backup (shared by the Backup menu and the reminder). */
export function exportFullBackup({ doc, today }: { doc: Doc; today: Ymd }, demo: boolean): void {
  download(strings.backup.jsonFile(today), buildBackup(doc, Date.now(), demo), "application/json");
}
