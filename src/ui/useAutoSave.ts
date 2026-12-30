import { useEffect, useState } from "preact/hooks";
import { fileSaveSupported, type FileHandleLike, type FileMirror, type MirrorStatus } from "../storage/fileMirror";
import { importBackup } from "../domain/data";
import { isDemoBackup, parseBackup } from "../export/json";
import type { AppData } from "./useAppData";
import { strings } from "./strings";

export interface AutoSave {
  /** False when the browser cannot write to a chosen file (Firefox, Android…) or storage is unavailable. */
  supported: boolean;
  status: MirrorStatus;
  /** False while the app is still finding out whether a file is linked (the status is "off" meanwhile). */
  ready: boolean;
  /** "new": the browser's Save dialog (it empties a file that already exists); "existing": the Open dialog, which keeps the file so its backup can be merged. */
  choose(mode?: "new" | "existing"): Promise<void>;
  resume(): Promise<void>;
  stop(): Promise<void>;
}

type SavePicker = (opts: object) => Promise<FileHandleLike>;
type OpenPicker = (opts: object) => Promise<FileHandleLike[]>;

export function useAutoSave(data: AppData, mirror: FileMirror | undefined, toast: (msg: string) => void): AutoSave {
  const [status, setStatus] = useState<MirrorStatus>(mirror?.status ?? { state: "off" });
  useEffect(() => {
    if (!mirror) return;
    setStatus(mirror.status);
    return mirror.subscribe(setStatus);
  }, [mirror]);

  const choose = async (mode: "new" | "existing" = "new") => {
    if (!mirror) return;
    const types = [{ description: strings.autosave.fileType, accept: { "application/json": [".json"] } }];
    let handle: FileHandleLike;
    try {
      if (mode === "existing") {
        // The Open dialog does not touch the file; writing needs the user's permission, asked here (inside the click).
        const w = window as unknown as { showOpenFilePicker: OpenPicker };
        handle = (await w.showOpenFilePicker({ types, multiple: false }))[0]!;
        if (handle.requestPermission && (await handle.requestPermission({ mode: "readwrite" })) !== "granted") return;
      } else {
        handle = await (window as unknown as { showSaveFilePicker: SavePicker }).showSaveFilePicker({ suggestedName: strings.autosave.suggestedName, types });
      }
    } catch {
      return; // picker closed
    }
    const previous = await mirror.enable(handle);
    // The file already holds a backup (same file chosen again, or from another computer): merge it first.
    let merged = false;
    if (previous.trim() && !isDemoBackup(previous)) {
      try {
        const incoming = parseBackup(previous, data.today);
        data.updateDoc((current) => importBackup(current, incoming).doc);
        merged = true;
      } catch {
        // not a backup: it will simply be replaced
      }
    }
    if (!merged) mirror.schedule(data.doc);
    await mirror.flush();
    toast(strings.autosave.started(handle.name));
  };

  return {
    supported: !!mirror && fileSaveSupported(),
    status,
    ready: !mirror || mirror.initialized,
    choose,
    resume: async () => {
      await mirror?.resume();
    },
    stop: async () => {
      // Write what is still waiting first, so that the file really keeps the latest data.
      await mirror?.flush();
      await mirror?.disable();
      toast(strings.autosave.stopped);
    },
  };
}
