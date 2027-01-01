import { newId } from "../domain/actions";
import { addAttachment, MAX_DOCS } from "../domain/documents";
import type { AppData } from "./useAppData";
import { whileSaving } from "./useAppData";
import { FileRefused, prepareFile, type Refusal } from "./prepareFile";
import { strings } from "./strings";

/** Always left free on the device for the expenses themselves: a file must never be what prevents one from being saved. */
const RESERVE = 5 * 1024 * 1024;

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
export async function attachFiles(data: AppData, claimId: string, docId: string, chosen: File[]): Promise<string> {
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
    if (left !== undefined && left < p.size + RESERVE) return "full";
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
    const why = await whileSaving(one(f));
    if (!why) added++;
    else if (why === "clock") return strings.clock.refused;
    else if (why === "gone") return strings.toast.gone;
    else refused.push(S.refused[why](f.name));
  }
  return [added ? S.added(added) : "", ...refused].filter(Boolean).join(" ");
}
