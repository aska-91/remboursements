import type { Doc, Ymd } from "../domain/types";
import { buildBackup } from "../export/json";
import { addFiles } from "../export/attachments";
import type { FileStore } from "../storage/Storage";
import { download, downloadBlob } from "./download";
import { strings } from "./strings";

/** Downloads a full JSON backup (shared by the Backup menu and the reminder). */
export function exportFullBackup({ doc, today }: { doc: Doc; today: Ymd }, demo: boolean): void {
  download(strings.backup.jsonFile(today), buildBackup(doc, Date.now(), demo), "application/json");
}

/** The same with the content of the attached files. Nothing is downloaded when one of them cannot be read. */
export async function exportWithFiles({ doc, today }: { doc: Doc; today: Ymd }, demo: boolean, files: FileStore): Promise<{ included: number; missing: number }> {
  const { parts, included, missing } = await addFiles(buildBackup(doc, Date.now(), demo), doc.claims, files);
  downloadBlob(strings.backup.jsonFilesFile(today), new Blob(parts, { type: "application/json" }));
  return { included, missing };
}
