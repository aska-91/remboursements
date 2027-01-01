import type { Attachment } from "../domain/types";
import { buildBackup } from "../export/json";
import { addFiles } from "../export/attachments";
import { strings } from "./strings";
import { download, downloadBlob } from "./download";
import type { AppData } from "./useAppData";
import type { BackupReminder } from "./useBackupReminder";

export interface ExportContext {
  data: AppData;
  demo: boolean;
  backup: BackupReminder;
  toast: (msg: string) => void;
}

/** Downloads a full JSON backup without the attached files (shared by the Backup menu and the reminder). */
export function exportWithoutFiles({ data, demo, backup, toast }: ExportContext): void {
  const { doc, today } = data.atThisMoment();
  download(strings.backup.jsonFile(today), buildBackup(doc, Date.now(), demo), "application/json");
  backup.backedUp();
  toast(doc.claims.some((c) => c.attachments?.length) ? strings.backup.exportedWithout : strings.backup.exported);
}

/**
 * The same with the content of the attached files, or of `part` of them. Nothing is downloaded when one of them cannot be read.
 * False when that happened. Whether every file is now in a backup is for the caller to say: it knows about the other parts.
 */
export async function exportWithFiles({ data, demo, backup, toast }: ExportContext, part?: { k: number; n: number; ids: string[] }): Promise<boolean> {
  const B = strings.backup;
  const { doc, today } = data.atThisMoment();
  try {
    const { parts, included, missing } = await addFiles(buildBackup(doc, Date.now(), demo), doc.claims, data.files, part?.ids);
    downloadBlob(B.jsonFilesFile(today, part), new Blob(parts, { type: "application/json" }));
    backup.backedUp();
    toast(B.exportedWith(included, missing));
    return true;
  } catch {
    toast(B.filesFailed);
    return false;
  }
}

export const weightOf = (files: readonly Attachment[]): number => files.reduce((s, f) => s + f.size, 0);
