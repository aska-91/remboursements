/**
 * Journal entries are stored as text when the action happens, in the language
 * active at that moment. Their wording lives here, not in the UI strings.
 */
import type { InfoPart, LinePart, Source } from "./types";
import { formatDate } from "./dates";
import { parseAmount, plainMoney as m } from "./money";
import { getLang, type Lang } from "./locale";

const SOURCES_BY_LANG: Record<Lang, Record<Source, string>> = {
  en: { social_security: "Sécurité sociale", mutuelle: "Mutuelle", retailer: "Retailer", grant: "Grant", other: "Other" },
  fr: { social_security: "Sécurité sociale", mutuelle: "Mutuelle", retailer: "Enseigne", grant: "Subvention", other: "Autre" },
};

export function sourceNames(lang: Lang = getLang()): Record<Source, string> {
  return SOURCES_BY_LANG[lang];
}

const opt = (cond: unknown, s: string) => (cond ? s : "");
/** French "de" before a name, with the elision: de Mutuelle, d'Enseigne, d'Autre. */
export const deFr = (name: string) => (/^[aeiouhàâéèêîôûAEIOUHÀÂÉÈÊÎÔÛ]/.test(name) ? `d'${name}` : `de ${name}`);
const fd = formatDate;

const en = {
  created: (amount: number) => `Expense created: ${m(amount)} advanced`,
  edited: (removed: string[]) => "Expense edited" + opt(removed.length, ` · line removed: ${removed.join(", ")}`),
  received: (amount: number, src: string, date: string, gap: number, writeOff: boolean) =>
    `Received ${m(amount)} from ${src} on ${fd(date)}` +
    opt(gap > 0, `: gap of ${m(gap)}${writeOff ? ", accepted as out-of-pocket" : " to chase"}`),
  receiptUndone: (src: string) => `Receipt cancelled (${src})`,
  chased: (src: string, date: string, text: string, newDue: string) =>
    `Chased ${src} on ${fd(date)}` + opt(text, `: ${text}`) + opt(newDue, ` · new expected date ${fd(newDue)}`),
  refused: (src: string, reason: string) => `Refused by ${src}: ${reason}`,
  refusalUndone: (src: string) => `Refusal cancelled (${src})`,
  writtenOff: (amount: number, src: string) => `Missing ${m(amount)} (${src}) accepted as out-of-pocket`,
  gapReopened: (src: string) => `Gap reopened (${src})`,
  sent: (date: string, how: string) => `Request sent on ${fd(date)}` + opt(how, ` (${how})`),
  returned: (date: string, tracking: string, refundDue: string) =>
    `Item returned on ${fd(date)}` + opt(tracking, ` · tracking ${tracking}`) + opt(refundDue, ` · refund expected by ${fd(refundDue)}`),
  cancelled: (reason: string) => `Expense cancelled: ${reason}`,
  restored: () => "Expense restored",
  archived: () => "Archived",
  unarchived: () => "Restored from archive",
  note: (date: string, text: string) => `${fd(date)}: ${text}`,
  recurringCreated: (label: string) => `Created automatically by the recurring expense "${label}"`,
  docAdded: (label: string) => `Document added to the checklist: ${label}`,
  docRemoved: (label: string) => `Document removed from the checklist: ${label}`,
  docRenamed: (from: string, to: string) => `Document renamed: ${from} → ${to}`,
  docSent: (label: string, date: string) => `Document sent on ${fd(date)}: ${label}`,
  docUnsent: (label: string) => `Document no longer marked as sent: ${label}`,
  fileAdded: (name: string) => `File attached: ${name}`,
  fileRemoved: (name: string) => `File deleted: ${name}`,
  fileLinked: (name: string, label: string) => (label ? `File filed under ${label}: ${name}` : `File no longer filed under a document: ${name}`),
};

/** Same wording as the prototype where it existed. */
const fr: typeof en = {
  created: (amount) => `Dépense créée : ${m(amount)} avancés`,
  edited: (removed) => "Dépense modifiée" + opt(removed.length, ` · ligne retirée : ${removed.join(", ")}`),
  received: (amount, src, date, gap, writeOff) =>
    `Reçu ${m(amount)} ${deFr(src)} le ${fd(date)}` +
    opt(gap > 0, ` : écart de ${m(gap)}${writeOff ? ", classé en reste à charge" : " à relancer"}`),
  receiptUndone: (src) => `Réception annulée (${src})`,
  chased: (src, date, text, newDue) =>
    `Relance ${src} le ${fd(date)}` + opt(text, ` : ${text}`) + opt(newDue, ` · nouvelle date prévue le ${fd(newDue)}`),
  refused: (src, reason) => `Refus ${src} : ${reason}`,
  refusalUndone: (src) => `Refus annulé (${src})`,
  writtenOff: (amount, src) => `Manque de ${m(amount)} (${src}) classé en reste à charge`,
  gapReopened: (src) => `Écart rouvert (${src})`,
  sent: (date, how) => `Demande envoyée le ${fd(date)}` + opt(how, ` (${how})`),
  returned: (date, tracking, refundDue) =>
    `Article retourné le ${fd(date)}` + opt(tracking, ` · suivi ${tracking}`) + opt(refundDue, ` · remboursement attendu avant le ${fd(refundDue)}`),
  cancelled: (reason) => `Dépense annulée : ${reason}`,
  restored: () => "Dépense rétablie",
  archived: () => "Archivée",
  unarchived: () => "Restaurée depuis les archives",
  note: (date, text) => `${fd(date)} : ${text}`,
  recurringCreated: (label) => `Créée automatiquement par la dépense récurrente « ${label} »`,
  docAdded: (label) => `Document ajouté à la liste : ${label}`,
  docRemoved: (label) => `Document retiré de la liste : ${label}`,
  docRenamed: (from, to) => `Document renommé : ${from} → ${to}`,
  docSent: (label, date) => `Document envoyé le ${fd(date)} : ${label}`,
  docUnsent: (label) => `Document plus marqué comme envoyé : ${label}`,
  fileAdded: (name) => `Fichier joint : ${name}`,
  fileRemoved: (name) => `Fichier supprimé : ${name}`,
  fileLinked: (name, label) => (label ? `Fichier classé sous ${label} : ${name}` : `Fichier classé sous aucun document : ${name}`),
};

const BY_LANG: Record<Lang, typeof en> = { en, fr };

/** Journal texts in the current language; sources are given as codes. */
export const journal = {
  created: (amount: number) => BY_LANG[getLang()].created(amount),
  edited: (removed: { source: Source; expected: number }[] = []) =>
    BY_LANG[getLang()].edited(removed.map((r) => `${sourceNames()[r.source]} ${m(r.expected)}`)),
  received: (amount: number, src: Source, date: string, gap: number, writeOff: boolean) =>
    BY_LANG[getLang()].received(amount, sourceNames()[src], date, gap, writeOff),
  receiptUndone: (src: Source) => BY_LANG[getLang()].receiptUndone(sourceNames()[src]),
  chased: (src: Source, date: string, text: string, newDue: string) => BY_LANG[getLang()].chased(sourceNames()[src], date, text, newDue),
  refused: (src: Source, reason: string) => BY_LANG[getLang()].refused(sourceNames()[src], reason),
  refusalUndone: (src: Source) => BY_LANG[getLang()].refusalUndone(sourceNames()[src]),
  writtenOff: (amount: number, src: Source) => BY_LANG[getLang()].writtenOff(amount, sourceNames()[src]),
  gapReopened: (src: Source) => BY_LANG[getLang()].gapReopened(sourceNames()[src]),
  sent: (date: string, how: string) => BY_LANG[getLang()].sent(date, how),
  returned: (date: string, tracking: string, refundDue: string) => BY_LANG[getLang()].returned(date, tracking, refundDue),
  cancelled: (reason: string) => BY_LANG[getLang()].cancelled(reason),
  restored: () => BY_LANG[getLang()].restored(),
  archived: () => BY_LANG[getLang()].archived(),
  unarchived: () => BY_LANG[getLang()].unarchived(),
  note: (date: string, text: string) => BY_LANG[getLang()].note(date, text),
  recurringCreated: (label: string) => BY_LANG[getLang()].recurringCreated(label),
  docAdded: (label: string) => BY_LANG[getLang()].docAdded(label),
  docRemoved: (label: string) => BY_LANG[getLang()].docRemoved(label),
  docRenamed: (from: string, to: string) => BY_LANG[getLang()].docRenamed(from, to),
  docSent: (label: string, date: string) => BY_LANG[getLang()].docSent(label, date),
  docUnsent: (label: string) => BY_LANG[getLang()].docUnsent(label),
  fileAdded: (name: string) => BY_LANG[getLang()].fileAdded(name),
  fileRemoved: (name: string) => BY_LANG[getLang()].fileRemoved(name),
  fileLinked: (name: string, label: string) => BY_LANG[getLang()].fileLinked(name, label),
};

/** Prefixes of a cancellation entry in every language, to find the reason again. */
export const CANCEL_PREFIXES = [en.cancelled(""), fr.cancelled("")];

/** What a journal entry says was changed. */
export interface Touched {
  info: readonly InfoPart[] | "all";
  lines: readonly LinePart[] | "all";
  /** The refund line the entry is about is of this source. Absent: every line. */
  source?: Source;
  /** The entry gave the line something still visible on it (a payment, a refusal, a reminder), as opposed to an undo. */
  leaves?: "money" | "refusal" | "chase";
  /** The entry undid it. */
  clears?: "money" | "refusal";
}
const FORM: readonly InfoPart[] = ["amount", "date", "label", "kind", "project", "beneficiary", "ref", "notes", "refundMode", "returnBy", "returned", "request", "sent"];
const ENTRIES: [RegExp, Touched][] = [
  [/^\d\d\/\d\d\/\d{4} ?:/, { info: [], lines: [] }], // a note
  [/^(Expense edited|Dépense modifiée)/, { info: FORM, lines: ["plan"] }],
  [/^(Expense created|Dépense créée|Created automatically|Créée automatiquement)/, { info: FORM, lines: ["plan"] }],
  [/^(Received|Reçu|Receipt cancelled|Réception annulée|Missing|Manque de|Gap reopened|Écart rouvert) /, { info: [], lines: ["money"] }],
  [/^(Chased|Relance) /, { info: [], lines: ["chase", "plan"] }],
  [/^(Refused by|Refus|Refusal cancelled|Refus annulé) /, { info: [], lines: ["refusal"] }],
  [/^(Request sent|Demande envoyée) /, { info: ["sent"], lines: [] }],
  [/^(Item returned|Article retourné) /, { info: ["returned"], lines: ["plan"] }],
  [/^(Expense cancelled:|Dépense annulée :|Expense restored|Dépense rétablie)/, { info: ["cancelled"], lines: [] }],
  // Documents and files carry their own times (see DocEntry): nothing else of the expense is concerned.
  [/^(Document|File|Fichier) /, { info: [], lines: [] }],
  [/^(Archived|Archivée|Restored from archive|Restaurée depuis les archives)$/, { info: ["archived"], lines: [] }],
];

/** Entries written by some versions have the no-break spaces of French amounts. */
const plain = (text: string) => text.replace(/[\u00a0\u202f]/g, " ");

/** What an entry was about, for records without their own times (see stamps.ts). An entry not recognised may have changed anything. */
export function entryTouches(stored: string): Touched {
  const text = plain(stored);
  const found = ENTRIES.find(([r]) => r.test(text))?.[1];
  if (!found) return { info: "all", lines: "all" };
  const name = SOURCE_NAMED.exec(found.info.length || !found.lines.length ? "" : text)?.[1];
  if (!name) return found;
  const leaves = LEAVES.find(([r]) => r.test(text))?.[1];
  return { ...found, source: SOURCE_OF.get(name)!, ...(leaves ? { leaves } : {}), ...(undoesPayment(text) ? { clears: "money" } : /^(Refusal cancelled|Refus annulé) /.test(text) ? { clears: "refusal" } : {}) };
}

/** Name of a source, in either language, to its code. */
const SOURCE_OF = new Map(Object.values(SOURCES_BY_LANG).flatMap((names) => Object.entries(names).map(([code, name]) => [name, code as Source] as const)));
/** The source an entry about one line names: always before anything typed by hand (a reason, a comment). */
const SOURCE_NAMED = new RegExp(String.raw`(?:from |de |d'|by |Chased |Relance |Refus |\()(${[...SOURCE_OF.keys()].join("|")})(?: on | le | ?:|\))`);
const LEAVES: [RegExp, NonNullable<Touched["leaves"]>][] = [
  [/^(Received|Reçu) /, "money"],
  [/^(Refused by|Refus) /, "refusal"],
  [/^(Chased|Relance) /, "chase"],
];

/** The payment an entry records, in either language. */
export function readPayment(stored: string): { amount: number; source: Source; date: string } | undefined {
  const text = plain(stored);
  const x = /^Received (\S+) from (.+?) on (\d\d\/\d\d\/\d{4})/.exec(text) ?? /^Reçu ([\d ,]+ €) (?:de |d')(.+?) le (\d\d\/\d\d\/\d{4})/.exec(text);
  const amount = x && parseAmount(x[1]!);
  const source = x && SOURCE_OF.get(x[2]!);
  return x && amount && source ? { amount, source, date: x[3]! } : undefined;
}

/** An entry after which the total of a line is no longer the sum of its payments. */
export const undoesPayment = (text: string) => /^(Receipt cancelled|Réception annulée) /.test(text);
