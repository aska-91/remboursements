import type { Doc, Timestamp } from "../domain/types";
import { mergeDocs, settleDoc } from "../domain/data";
import { sameContent } from "../domain/mergeClaims";
import type { Storage } from "./Storage";

/**
 * The data an open window works on, and the only place where it is read from or written to the device.
 *
 * A clock that is put forward or back while the window stays open changes which recorded times look impossible (see
 * domain/clock.ts), and bringing them back at two different moments does not give the same times. As the time of a journal
 * entry is what tells it apart, the window and the device would then no longer recognise their own entries, and each merge
 * would add them once more. Hence two rules, which keep the two always equal:
 * - The times are only brought back by a change, in the window and on the device at once, seen from the same instant. What is
 *   shown meanwhile (`shown`) is a view: it is never kept.
 * - What was read from the device replaces the data here; it is merged only with changes that could not be saved.
 */
export class OpenDoc {
  /** Reads and saves are numbered: only the answer of the latest one started is taken. */
  private latest = 0;
  private saving = 0;
  /** The latest change saved, and the latest that could not be. */
  private saved = 0;
  private failed = 0;
  /** Another window saved while a save was under way here. */
  private missed = false;

  constructor(private doc: Doc, private storage: Storage, private onChange: (shown: Doc) => void = () => {}) {}

  /** What to show: impossible times look right at once, although nothing is changed until something is saved. */
  get shown(): Doc {
    return settleDoc(this.doc, Date.now());
  }

  /** True when some times will be brought back by the next change. */
  get unsettled(): boolean {
    return this.shown !== this.doc;
  }

  /** Applies a change here at once, and saves it. An error in `edit` is thrown before anything is changed. Resolves with what the device holds. */
  change(edit: (d: Doc, now: Timestamp) => Doc): Promise<Doc> {
    const now = Date.now();
    this.keep(edit(settleDoc(this.doc, now), now));
    return this.save(now);
  }

  private async save(now: Timestamp): Promise<Doc> {
    const turn = ++this.latest;
    this.saving++;
    let stored: Doc;
    try {
      stored = await this.storage.save(this.doc, now);
      this.saved = Math.max(this.saved, turn);
    } catch (e) {
      this.failed = Math.max(this.failed, turn);
      throw e;
    } finally {
      this.saving--;
      if (!this.saving && (this.missed || turn !== this.latest)) void this.refresh();
    }
    if (!this.saving && turn === this.latest) this.take(stored);
    return stored;
  }

  /** Reads the device again: another window, or the linked file, changed it. */
  async refresh(): Promise<void> {
    if (this.saving) return void (this.missed = true); // read once the save is over
    this.missed = false;
    const turn = ++this.latest;
    const stored = await this.storage.load().catch(() => undefined);
    if (stored && turn === this.latest) this.take(stored);
  }

  private take(stored: Doc): void {
    this.keep(this.failed > this.saved ? mergeDocs(settleDoc(this.doc, Date.now()), stored) : adopt(this.doc, stored));
  }

  private keep(next: Doc): void {
    this.doc = next;
    this.onChange(this.shown);
  }
}

/** `stored`, in the order of `current` and with its very same objects where nothing differs (so that cards are not drawn again). */
function adopt(current: Doc, stored: Doc): Doc {
  const list = <T extends { id: string }>(cur: T[], next: T[]): T[] => {
    const left = new Map(next.map((x) => [x.id, x]));
    const out: T[] = [];
    for (const x of cur) {
      const y = left.get(x.id);
      if (y) out.push(sameContent(x, y) ? x : y);
      left.delete(x.id);
    }
    out.push(...left.values());
    return out.length === cur.length && out.every((x, k) => x === cur[k]) ? cur : out;
  };
  return {
    ...stored,
    claims: list(current.claims, stored.claims),
    budgets: list(current.budgets ?? [], stored.budgets ?? []),
    recurring: list(current.recurring ?? [], stored.recurring ?? []),
  };
}
