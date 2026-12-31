import type { Doc, Timestamp } from "./types";
import { mergeDocs, settleDoc } from "./data";

/**
 * The data an open window works on. The clock of the device may be put right while the window stays open: the times recorded
 * before are then brought back here exactly as they are when the device is read again. Otherwise the window and the device
 * would disagree on them, and each save would add the same journal entries once more, or put an old budget back.
 */
export class OpenDoc {
  constructor(private doc: Doc, private clock: () => Timestamp = Date.now) {}

  /** What any change, save or merge starts from. */
  get current(): Doc {
    return (this.doc = settleDoc(this.doc, this.clock()));
  }

  set(next: Doc): void {
    this.doc = next;
  }

  /** Takes in what was read from the device. */
  merge(stored: Doc): Doc {
    return (this.doc = mergeDocs(this.current, stored));
  }
}
