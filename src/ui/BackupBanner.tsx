import { useState } from "preact/hooks";
import { MAX_BACKUP_FILES, weightInBackup } from "../export/attachments";
import { exportWithFiles, exportWithoutFiles, weightOf, type ExportContext } from "./exportBackup";
import type { FilesHere } from "./useFilesHere";
import { strings } from "./strings";

/** Data, or attached files, that are in no backup. The button exports everything in one go; the files can be left out. */
export function BackupBanner({ files, ...ctx }: ExportContext & { files: FilesHere }) {
  const R = strings.reminder;
  const { backup } = ctx;
  const [withFiles, setWithFiles] = useState(true);
  const r = backup.reminder;
  if (!r) return null;
  const weight = weightOf(files.list);
  const fits = weight <= MAX_BACKUP_FILES;
  const n = backup.unsavedFiles;
  const exportNow = async () => {
    if (!files.list.length || !fits || (!withFiles && r.kind !== "files")) return exportWithoutFiles(ctx);
    const at = Date.now();
    if (await exportWithFiles(ctx)) backup.filesBackedUp(at);
  };
  return (
    <div class="banner warn no-print" role="status">
      <span>
        {r.kind === "files" ? R.files(r.count, r.days) : (r.kind === "never" ? R.never(r.days) : R.old(r.days)) + (n ? R.filesToo(n) : "")}
        {n > 0 && !fits && ` ${R.filesInMenu}`}
      </span>
      <span class="row">
        {files.list.length > 0 && fits && r.kind !== "files" && (
          <label class="chk">
            <input type="checkbox" checked={withFiles} onChange={(e) => setWithFiles(e.currentTarget.checked)} />
            <span>{strings.backup.withFiles(strings.docs.size(weightInBackup(weight)))}</span>
          </label>
        )}
        {(r.kind !== "files" || fits) && <button type="button" class="btn small primary" onClick={() => void exportNow()}>{R.exportNow}</button>}
        <button type="button" class="btn small" onClick={backup.snooze}>{R.later}</button>
      </span>
    </div>
  );
}
