import { useCallback, useEffect, useMemo, useState } from "preact/hooks";
import type { Attachment } from "../domain/types";
import { uniqueFiles } from "../export/attachments";
import type { AppData } from "./useAppData";

export interface FilesHere {
  /** The attached files whose content is on this device (known shortly after the app opens). */
  list: readonly Attachment[];
  /** Changes when files arrived without any change of the expenses (a backup was imported). */
  version: number;
  arrived: () => void;
}

export function useFilesHere(data: AppData): FilesHere {
  const named = useMemo(() => [...uniqueFiles(data.doc.claims).values()], [data.doc.claims]);
  const key = named.map((f) => f.id).join();
  const [here, setHere] = useState<ReadonlySet<string>>(new Set());
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (!key) return setHere(new Set());
    let current = true;
    data.files.present(named.map((f) => f.id)).then((ids) => { if (current) setHere(ids); }, () => undefined);
    return () => { current = false; };
  }, [key, version]);
  return {
    list: useMemo(() => named.filter((f) => here.has(f.id)), [named, here]),
    version,
    arrived: useCallback(() => setVersion((v) => v + 1), []),
  };
}
