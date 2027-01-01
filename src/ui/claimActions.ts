import type { Attachment, Claim, DocEntry, Item } from "../domain/types";
import * as D from "../domain/documents";
import { attachFiles, spaceLeft } from "./attachFiles";
import * as A from "../domain/actions";
import { today } from "../domain/dates";
import { itemRemaining } from "../domain/status";
import type { AppData } from "./useAppData";
import type { ActionConfig } from "./dialogs/ActionDialog";
import type { ConfirmConfig } from "./dialogs/ConfirmDialog";
import { rememberNeighbour } from "./focusNext";
import { strings } from "./strings";

export type DialogSpec =
  | { kind: "action"; cfg: ActionConfig; claimId: string }
  /** `anyClock`: records nothing, so it is offered even while the clock is wrong. */
  | { kind: "confirm"; cfg: ConfirmConfig; claimId?: string; anyClock?: boolean }
  | { kind: "receipt"; claimId: string; itemId: string }
  | { kind: "form"; claimId?: string; copyOfId?: string }
  | { kind: "lock"; mode: "set" | "change" | "remove" }
  | { kind: "budget"; budgetId?: string }
  | { kind: "recurring"; recurringId?: string }
  /** An attached file, shown. */
  | { kind: "file"; claimId: string; fileId: string }
  | { kind: "guide" };

/** What the "Documents" section of a card can do. */
export interface DocActions {
  add(c: Claim, label: string): void;
  addOther(c: Claim): void;
  rename(c: Claim, d: DocEntry): void;
  remove(c: Claim, d: DocEntry): void;
  /** False when nothing was recorded because the clock is wrong. */
  setSent(c: Claim, d: DocEntry, sent: boolean): boolean;
  /** Resolves once every file is added or refused (said on screen). */
  attach(c: Claim, files: File[]): Promise<void>;
  /** False as for `setSent`. */
  link(c: Claim, f: Attachment, docId: string): boolean;
  view(c: Claim, f: Attachment): void;
  deleteFile(c: Claim, f: Attachment, here: boolean): void;
  /** Which files of this expense are on this device, and how much room the files take. Their content is not read. */
  state(c: Claim): Promise<FilesState>;
}
export interface FilesState { present: Set<string>; count: number; bytes: number; left: number | undefined }

/** Everything a card (or the to-do list) can do. */
export interface ClaimActions {
  receive(c: Claim, i: Item): void;
  chase(c: Claim, i: Item): void;
  refuse(c: Claim, i: Item): void;
  writeOff(c: Claim, i: Item): void;
  undoReceipt(c: Claim, i: Item): void;
  reopenGap(c: Claim, i: Item): void;
  undoRefusal(c: Claim, i: Item): void;
  markReturned(c: Claim): void;
  markSent(c: Claim): void;
  addNote(c: Claim): void;
  cancel(c: Claim): void;
  restore(c: Claim): void;
  archive(c: Claim): void;
  unarchive(c: Claim): void;
  delete(c: Claim): void;
  edit?(c: Claim): void;
  duplicate?(c: Claim): void;
  docs: DocActions;
}

export function makeClaimActions(
  data: AppData,
  open: (d: DialogSpec) => void,
  toast: (msg: string) => void,
): ClaimActions {
  const d = strings.dialog;
  const src = (i: Item) => strings.sources[i.source];
  const upd = data.updateClaim;
  const S = strings.docs;
  const docs: DocActions = {
    add: (c, label) => {
      if ((c.docs?.length ?? 0) >= D.MAX_DOCS) return toast(S.tooMany(D.MAX_DOCS));
      upd(c.id, (x, now) => D.addDoc(x, label, now));
    },
    addOther: (c) => {
      if ((c.docs?.length ?? 0) >= D.MAX_DOCS) return toast(S.tooMany(D.MAX_DOCS));
      open({ kind: "action", claimId: c.id, cfg: { title: S.otherTitle, info: c.label, text: { label: S.name, required: true, short: D.MAX_LABEL }, okLabel: S.add, onOk: (v) => upd(c.id, (x, now) => D.addDoc(x, v.text, now)) } });
    },
    rename: (c, e) =>
      open({ kind: "action", claimId: c.id, cfg: { title: S.renameTitle, info: c.label, text: { label: S.name, required: true, short: D.MAX_LABEL, value: e.label }, okLabel: S.rename, onOk: (v) => upd(c.id, (x, now) => D.renameDoc(x, e.id, v.text, now)) } }),
    remove: (c, e) => {
      if (upd(c.id, (x, now) => D.removeDoc(x, e.id, now))) toast(S.removed);
    },
    setSent: (c, e, sent) => upd(c.id, (x, now) => D.setDocSent(x, e.id, sent, today(), now)),
    attach: async (c, files) => toast(await attachFiles(data, c.id, "", files)),
    link: (c, f, docId) => upd(c.id, (x, now) => D.linkAttachment(x, f.id, docId, now)),
    view: (c, f) => open({ kind: "file", claimId: c.id, fileId: f.id }),
    deleteFile: (c, f, here) =>
      open({
        kind: "confirm",
        claimId: c.id,
        cfg: {
          title: S.deleteTitle, message: S.deleteMessage(f.name) + (here ? "" : S.deleteElsewhere), okLabel: S.deleteOk, danger: true,
          onOk: () => {
            if (upd(c.id, (x, now) => D.removeAttachment(x, f.id, now))) toast(S.fileDeleted);
          },
        },
      }),
    state: async (c) => {
      const [present, left] = await Promise.all([data.files.present((c.attachments ?? []).map((f) => f.id)).catch(() => new Set<string>()), spaceLeft()]);
      return { present, left, ...D.filesTotal(data.peek().claims) };
    },
  };
  return {
    docs,
    receive: (c, i) => open({ kind: "receipt", claimId: c.id, itemId: i.id }),
    chase: (c, i) =>
      open({
        kind: "action",
        claimId: c.id,
        cfg: {
          title: d.chaseTitle(src(i)),
          info: d.chaseInfo(c.label, itemRemaining(c, i, today())),
          date: { label: d.chaseDate, value: today() },
          text: { label: d.chaseText },
          date2: { label: d.chaseNewDue, value: i.due },
          okLabel: d.chaseOk,
          onOk: (v) => upd(c.id, (x, now) => A.recordChase(x, i.id, v.date, v.text, v.date2 === i.due ? "" : v.date2, now)),
        },
      }),
    refuse: (c, i) =>
      open({
        kind: "action",
        claimId: c.id,
        cfg: {
          title: d.refuseTitle,
          info: `${c.label} · ${src(i)}`,
          text: { label: d.refuseText, required: true },
          okLabel: d.refuseOk,
          onOk: (v) => upd(c.id, (x, now) => A.refuseItem(x, i.id, v.text, now)),
        },
      }),
    writeOff: (c, i) => {
      if (upd(c.id, (x, now) => A.writeOffGap(x, i.id, now))) toast(strings.toast.writtenOff);
    },
    undoReceipt: (c, i) => upd(c.id, (x, now) => A.undoReceipt(x, i.id, now)),
    reopenGap: (c, i) => upd(c.id, (x, now) => A.reopenGap(x, i.id, now)),
    undoRefusal: (c, i) => upd(c.id, (x, now) => A.undoRefusal(x, i.id, now)),
    markReturned: (c) =>
      open({
        kind: "action",
        claimId: c.id,
        cfg: {
          title: d.returnedTitle,
          info: c.label,
          date: { label: d.returnedDate, value: today() },
          text: { label: d.returnedTracking },
          // Refund expected 14 days after the return date, recomputed if that date changes.
          date2: { label: d.returnedRefundDue, value: A.defaultRefundDue(today()), follows: A.defaultRefundDue },
          okLabel: d.returnedOk,
          onOk: (v) => upd(c.id, (x, now) => A.markReturned(x, v.date, v.text, v.date2, now)),
        },
      }),
    markSent: (c) =>
      open({
        kind: "action",
        claimId: c.id,
        cfg: {
          title: d.sentTitle,
          info: c.label,
          date: { label: d.sentDate, value: today() },
          text: { label: d.sentText },
          okLabel: d.sentOk,
          onOk: (v) => upd(c.id, (x, now) => A.markSent(x, v.date, v.text, now)),
        },
      }),
    addNote: (c) =>
      open({
        kind: "action",
        claimId: c.id,
        cfg: {
          title: d.noteTitle,
          info: c.label,
          date: { label: d.noteDate, value: today() },
          text: { label: d.noteText, required: true },
          okLabel: d.noteOk,
          onOk: (v) => upd(c.id, (x, now) => A.addNote(x, v.date, v.text, now)),
        },
      }),
    cancel: (c) =>
      open({
        kind: "action",
        claimId: c.id,
        cfg: {
          title: d.cancelTitle,
          info: d.cancelInfo(c.label),
          text: { label: d.cancelText, required: true },
          okLabel: d.cancelOk,
          onOk: (v) => upd(c.id, (x, now) => A.cancelClaim(x, v.text, now)),
        },
      }),
    restore: (c) => upd(c.id, (x, now) => A.restoreClaim(x, now)),
    archive: (c) => {
      if (upd(c.id, (x, now) => A.archiveClaim(x, today(), now))) toast(strings.toast.archived);
    },
    unarchive: (c) => upd(c.id, (x, now) => A.unarchiveClaim(x, now)),
    delete: (c) =>
      open({
        kind: "confirm",
        claimId: c.id,
        cfg: {
          title: d.deleteTitle,
          message: (c.cancelled ? d.deleteCancelledMessage(c.label) : d.deleteMessage(c.label)) + (c.attachments?.length ? S.goneWithExpense(c.attachments.length) : ""),
          okLabel: d.deleteOk,
          danger: true,
          onOk: () => {
            rememberNeighbour(c.id);
            if (data.updateDoc((doc, now) => A.deleteClaim(doc, c.id, now))) toast(strings.toast.deleted);
          },
        },
      }),
    edit: (c) => open({ kind: "form", claimId: c.id }),
    duplicate: (c) => open({ kind: "form", copyOfId: c.id }),
  };
}
