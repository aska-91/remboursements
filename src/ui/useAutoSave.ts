import { useEffect, useState } from "preact/hooks";
import { fileSaveSupported, withTimeout, type FileHandleLike, type FileMirror, type MirrorStatus } from "../storage/fileMirror";
import { importBackup } from "../domain/data";
import { today } from "../domain/dates";
import type { Claim } from "../domain/types";
import { holdsFiles } from "../export/attachments";
import { backupOddDates, isDemoBackup, parseBackup } from "../export/json";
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
  /** False when the file could not be brought up to date, or not unlinked, before stopping. */
  stop(): Promise<boolean>;
}

const names = (labels: string[]) => labels.slice(0, 3).join(", ") + (labels.length > 3 ? "…" : "");
/** End of a message after a merge: the expenses changed on both sides, and those of the file with an impossible date, up to three names each. */
export function checkNote(toCheck: Claim[], odd: string[] = []): string {
  return (toCheck.length ? strings.backup.toCheck(toCheck.length, names(toCheck.map((c) => c.label))) : "") +
    (odd.length ? strings.backup.oddDates(odd.length, names(odd)) : "");
}
/** Why a file was refused. */
export const refusal = (e: unknown): string => ((e as Error | null)?.name === "NewerFileError" ? strings.backup.newerFile : strings.backup.invalidFile);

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
    if (data.clockWrong()) return void toast(strings.clock.refused); // nothing could be saved, so nothing is linked
    let incoming: string | undefined;
    let odd: string[] = [];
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
        text = await withTimeout(handle.getFile().then((f) => f.text()), 10_000);
      } catch {
        return void toast(strings.autosave.unreadable);
      }
      if (text.trim()) {
        if (isDemoBackup(text)) return void toast(strings.backup.demoFile);
        if (holdsFiles(text)) return void toast(strings.autosave.hasFiles);
        try {
          parseBackup(text, today()); // refused here if it cannot be used
          incoming = text;
          odd = backupOddDates(text);
        } catch (e) {
          return void toast(refusal(e));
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
    let toCheck: Claim[] = [];
    data.updateDoc((current, now) => {
      if (!keep) return { ...current };
      const r = importBackup(current, parseBackup(keep, today(now), now)); // the clock may have been put right since
      toCheck = r.toCheck;
      return r.doc;
    });
    toast(strings.autosave.started(handle.name) + checkNote(toCheck, odd));
  };

  return {
    supported: !!mirror && fileSaveSupported(),
    status,
    ready: !mirror || mirror.initialized,
    choose,
    // What the file held and this computer did not have is shown by useAppData, as soon as it is read.
    resume: async () => { await mirror?.resume(); },
    stop: async () => {
      // Write what is still waiting first, so that the file really keeps the latest data.
      const done = await mirror?.flush(10_000);
      await mirror?.disable();
      toast(done === false ? strings.autosave.stoppedEarly : strings.autosave.stopped);
      return done !== false;
    },
  };
}
