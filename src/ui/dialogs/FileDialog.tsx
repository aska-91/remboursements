import { useEffect, useState } from "preact/hooks";
import type { Attachment } from "../../domain/types";
import { allowedType, downloadName, isPicture } from "../../domain/fileTypes";
import { formatDate, toYmd } from "../../domain/dates";
import type { FileStore } from "../../storage/Storage";
import { isDemo } from "../../demo/mode";
import { Dialog } from "../components/Dialog";
import { strings } from "../strings";

/**
 * An attached file. Its content is read from the device now, and only now; the address that gives access to it is given up
 * when the window closes (and all of them when the page is reloaded, hence when the app locks).
 */
export function FileDialog({ file, files, onClose }: { file: Attachment; files: FileStore; onClose: () => void }) {
  const S = strings.docs;
  const [url, setUrl] = useState<string | null | undefined>();
  const picture = isPicture(file.mime);
  useEffect(() => {
    let made = "";
    let closed = false;
    files.get(file.id).then((f) => {
      if (closed) return;
      if (!f) return setUrl(null);
      // Only the types the app knows keep their name: anything else can only be downloaded, never opened as a page.
      made = URL.createObjectURL(new Blob([f.bytes], { type: allowedType(f.mime) && f.mime === file.mime ? f.mime : "application/octet-stream" }));
      setUrl(made);
    }, () => setUrl(null));
    return () => {
      closed = true;
      // A tab or a download just started still needs it for a moment.
      if (made) setTimeout(() => URL.revokeObjectURL(made), picture ? 0 : 10_000);
    };
  }, [file.id]);
  return (
    <Dialog title={file.name} info={S.fileLine(S.size(file.size), file.addedAt ? formatDate(toYmd(file.addedAt)) : "?")} size="wide" onClose={onClose}>
      {url === undefined && <p role="status">{S.opening}</p>}
      {url === null && <p role="alert">{S.notHere}</p>}
      {url && picture && <img class="file-picture" src={url} alt={file.name} />}
      {url && file.mime === "application/pdf" && <p class="hint">{S.pdfNote}</p>}
      <div class="row end">
        {url && file.mime === "application/pdf" && <a class="btn small" href={url} target="_blank" rel="noopener">{S.openPdf}</a>}
        {url && <a class={`btn${picture ? "" : " primary"}`} href={url} download={(isDemo() ? "demo-" : "") + downloadName(file.name, file.mime)}>{S.download}</a>}
        <button type="button" class={`btn${picture ? " primary" : ""}`} data-autofocus onClick={onClose}>{S.close}</button>
      </div>
    </Dialog>
  );
}
