import { useEffect, useState } from "preact/hooks";
import { fileSaveSupported, type FileHandleLike, type FileMirror, type MirrorStatus } from "../storage/fileMirror";
import { importBackup } from "../domain/data";
import type { Doc } from "../domain/types";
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
  choose(mode: "new" | "existing"): Promise<void>;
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

  const choose = async (mode: "new" | "existing") => {
    if (!mirror) return;
    const types = [{ description: strings.autosave.fileType, accept: { "application/json": [".json"] } }];
    let handle: FileHandleLike;
    try {
      if (mode === "existing") {
        // The Open dialog does not touch the file; writing needs the user's permission, asked here (inside the click).
        const w = window as unknown as { showOpenFilePicker: OpenPicker };
        handle = (await w.showOpenFilePicker({ types, multiple: false }))[0]!;
      } else {
        handle = await (window as unknown as { showSaveFilePicker: SavePicker }).showSaveFilePicker({ suggestedName: strings.autosave.suggestedName, types });
      }
    } catch (e) {
      if ((e as { name?: string })?.name !== "AbortError") toast(strings.autosave.cannotOpen);
      return; // picker closed, or it failed (said above)
    }
    let incoming: Doc | undefined;
    if (mode === "existing") {
      // Nothing is linked and nothing is written until the file is known to be usable: a file we cannot
      // read or merge (not a backup, damaged, from the demo, from a newer version) is left exactly as it is.
      try {
        if (handle.requestPermission && (await handle.requestPermission({ mode: "readwrite" })) !== "granted") return void toast(strings.autosave.denied);
      } catch {
        return void toast(strings.autosave.denied);
      }
      let text: string;
      try {
        text = await (await handle.getFile()).text();
      } catch {
        return void toast(strings.autosave.unreadable);
      }
      if (text.trim()) {
        if (isDemoBackup(text)) return void toast(strings.backup.demoFile);
        try {
          incoming = parseBackup(text, data.today);
        } catch {
          return void toast(strings.backup.invalidFile);
        }
      }
    }
    try {
      await mirror.enable(handle);
    } catch {
      return void toast(strings.autosave.cannotOpen);
    }
    // The merge (or an unchanged save) goes through the normal save, which writes the file once the data is safely stored.
    const keep = incoming;
    data.updateDoc((current) => (keep ? importBackup(current, keep).doc : { ...current }));
    toast(strings.autosave.started(handle.name));
  };

  return {
    supported: !!mirror && fileSaveSupported(),
    status,
    ready: !mirror || mirror.initialized,
    choose,
    resume: async () => {
      const merged = await mirror?.resume();
      // The file held expenses this computer did not have: they are now in the data.
      if (merged) data.updateDoc(() => merged);
    },
    stop: async () => {
      // Write what is still waiting first, so that the file really keeps the latest data.
      await mirror?.flush();
      await mirror?.disable();
      toast(strings.autosave.stopped);
    },
  };
}
