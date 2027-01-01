import { newId } from "../domain/actions";
import { addAttachment, FREE_RESERVE, MAX_DOCS } from "../domain/documents";
import type { AppData } from "./useAppData";
import { FileRefused, prepareFile, type Refusal } from "./prepareFile";
import { addingStopped, whileAdding } from "./dirty";
import { noteAdding } from "./notice";
import { strings } from "./strings";

/** All the files being added, should two cards add some at the same time. */
let progress = { added: 0, of: 0, groups: 0 };

/** Space the browser still gives the app, when it says so. */
export async function spaceLeft(): Promise<number | undefined> {
  try {
    const { quota, usage } = (await navigator.storage?.estimate?.()) ?? {};
    return quota === undefined || usage === undefined ? undefined : Math.max(0, quota - usage);
  } catch {
    return undefined;
  }
}

/** Attaches files to an expense, one after the other. Returns what to say: how many were added, and why the others were not. */
export function attachFiles(data: AppData, claimId: string, docId: string, chosen: File[]): Promise<string> {
  return whileAdding(async () => {
    progress.groups++;
    progress.of += chosen.length;
    noteAdding(progress);
    try {
      return await addAll(data, claimId, docId, chosen);
    } finally {
      // Stopped by the lock before all were added: what was noted stays, to be said after the reload.
      if (!--progress.groups && (!addingStopped() || progress.added === progress.of)) {
        progress = { added: 0, of: 0, groups: 0 };
        noteAdding(null);
      }
    }
  });
}

async function addAll(data: AppData, claimId: string, docId: string, chosen: File[]): Promise<string> {
  const S = strings.docs;
  let added = 0;
  const refused: string[] = [];
  const one = async (f: File): Promise<Refusal | "full" | "many" | "clock" | "gone" | null> => {
    const claim = data.peek().claims.find((c) => c.id === claimId);
    if (!claim) return "gone";
    if ((claim.attachments?.length ?? 0) >= MAX_DOCS) return "many";
    if (data.clockWrong()) return "clock";
    let p;
    try {
      p = await prepareFile(f);
    } catch (e) {
      return e instanceof FileRefused ? e.why : "unreadable";
    }
    const left = await spaceLeft();
    if (left !== undefined && left < p.size + FREE_RESERVE) return "full";
    const id = newId();
    try {
      // The content first: an expense never names a file that could not be kept.
      await data.files.put({ id, mime: p.mime, bytes: p.bytes, at: Date.now() });
    } catch {
      return "full";
    }
    const there = data.peek().claims.some((c) => c.id === claimId);
    if (!there || !data.updateClaim(claimId, (c, now) => addAttachment(c, { id, name: p.name, mime: p.mime, size: p.size, docId }, now))) {
      await data.files.delete(id).catch(() => undefined); // else it is swept at a later start
      return there ? "clock" : "gone";
    }
    return null;
  };
  for (const f of chosen) {
    if (addingStopped()) return S.interrupted(added, chosen.length);
    const why = await one(f);
    if (!why) {
      added++;
      progress.added++;
      noteAdding(progress);
    }
    else if (why === "clock") return strings.clock.refused;
    else if (why === "gone") return strings.toast.gone;
    else refused.push(S.refused[why](f.name));
  }
  return [added ? S.added(added) : "", ...refused].filter(Boolean).join(" ");
}
