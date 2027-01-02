/** Calendar date "YYYY-MM-DD" (Europe/Paris), or "" when not set. */
export type Ymd = string;
/** Integer amount in euro cents. */
export type Cents = number;
/** Milliseconds since epoch. */
export type Timestamp = number;

/** What the history can split a family by (see report.ts). */
export type Dimension = "group" | "category" | "store" | "practitioner" | "subcategory" | "beneficiary";

interface Family {
  /** What is stored on the expense (`Claim.category`), the usual one first. A family without types of its own has one, named like it. */
  categories: readonly string[];
  /** The breakdowns of its history, the main one first. */
  breakdowns: readonly Dimension[];
  /** Who pays back, for a refund line added by hand (a return always starts with the retailer). */
  lineSource: Source;
  /** A claim to send by hand makes sense (care, a grant…). */
  request: boolean;
  /**
   * The first version of the files that knows this family (`formatVersion`, data.ts). An older app reads what it does not know
   * as "other", and drops its budgets and recurring expenses: a family added later needs a NEW version, and a new step of the database.
   */
  fileVersion: 3 | 5;
}

/**
 * The main families, in the order of every list: the only place where they are defined. Everything else is derived from this
 * table, or is checked against it: the texts (strings.*.ts) by TypeScript, the colours (`--fam-*`, styles.css) by
 * tests/family-table.test.ts. Health has fixed types; shopping is classified by store; the others by a free sub-category.
 */
export const FAMILIES = {
  health: {
    categories: ["gp", "specialist", "pharmacy", "dental_optical", "lab_tests", "physio", "insurance"],
    breakdowns: ["category", "practitioner", "beneficiary"], lineSource: "mutuelle", request: true, fileVersion: 3,
  },
  // A kept purchase, or an item bought to be sent back (with its return steps).
  shopping: { categories: ["purchase", "item_return"], breakdowns: ["store", "subcategory", "beneficiary"], lineSource: "other", request: false, fileVersion: 3 },
  travel: { categories: ["travel"], breakdowns: ["subcategory", "beneficiary"], lineSource: "grant", request: true, fileVersion: 3 },
  family: { categories: ["family"], breakdowns: ["beneficiary", "subcategory"], lineSource: "other", request: false, fileVersion: 3 },
  groceries: { categories: ["groceries"], breakdowns: ["subcategory", "beneficiary"], lineSource: "other", request: false, fileVersion: 3 },
  dining: { categories: ["dining"], breakdowns: ["subcategory", "beneficiary"], lineSource: "other", request: false, fileVersion: 5 },
  leisure: { categories: ["leisure"], breakdowns: ["subcategory", "beneficiary"], lineSource: "other", request: false, fileVersion: 5 },
  other: { categories: ["other"], breakdowns: ["subcategory", "beneficiary"], lineSource: "other", request: true, fileVersion: 3 },
} as const satisfies Record<string, Family>;
export type Group = keyof typeof FAMILIES;
export type Category = (typeof FAMILIES)[Group]["categories"][number];
/** Every family but health (which has types, practitioners and refund lines instead of a free sub-category). */
export type FreeGroup = Exclude<Group, "health">;

export const GROUPS = Object.keys(FAMILIES) as readonly Group[];
/** The categories to choose from inside a family. */
export const categoriesOf = (group: Group): readonly Category[] => FAMILIES[group].categories;
export const CATEGORIES: readonly Category[] = GROUPS.flatMap(categoriesOf);
export const HEALTH_CATEGORIES = FAMILIES.health.categories;
/** The only category with return steps (an item bought, then returned). */
export const SHOP_CATEGORY: Category = "item_return";

const GROUP_OF = Object.fromEntries(GROUPS.flatMap((g) => categoriesOf(g).map((c) => [c, g]))) as Record<Category, Group>;
export const groupOf = (category: Category): Group => GROUP_OF[category];

export const SOURCES = ["social_security", "mutuelle", "retailer", "grant", "other"] as const;
export type Source = (typeof SOURCES)[number];

export const REFUND_MODES = ["original_payment", "store_credit", "other"] as const;
export type RefundMode = (typeof REFUND_MODES)[number];

export interface JournalEntry {
  t: Timestamp;
  text: string;
}

/** The parts of an expense that two devices can change separately (their fields are in stamps.ts). */
export type InfoPart =
  | "amount" | "date" | "label" | "kind" | "project" | "beneficiary" | "ref" | "notes" | "refundMode"
  | "returnBy" | "returned" | "request" | "sent" | "cancelled" | "archived";
/** The same for a refund line: what is expected, what was received, a refusal, a reminder sent. */
export type LinePart = "plan" | "money" | "refusal" | "chase";

/** One expected refund line (e.g. the Sécurité sociale part of a doctor visit). */
export interface Item {
  id: string;
  source: Source;
  expected: Cents;
  due: Ymd;
  /** Cumulated amount received, or null if nothing received yet. */
  received: Cents | null;
  receivedDate: Ymd;
  /** Missing amount accepted as out-of-pocket. */
  writeOff: boolean;
  refused: boolean;
  refusedReason: string;
  lastChase: Ymd;
  /** When this line was added or last changed (the time of the journal entry), to merge two devices line by line. Absent in older data. */
  mod?: Timestamp;
  /** When each part of it last changed (see stamps.ts). Absent in older data. */
  at?: Partial<Record<LinePart, Timestamp>>;
}

/** The parts of a checklist entry that two devices can change separately. */
export type DocPart = "label" | "sent";

/** One entry of the optional checklist of documents (care sheet, invoice…). Purely informative: no status, alert or total looks at it. */
export interface DocEntry {
  id: string;
  /** Free text, as typed or as suggested at that moment. */
  label: string;
  /** Sent or handed over. */
  sent: boolean;
  sentDate: Ymd;
  /** When it was added or last changed (the time of the journal entry), to merge two devices entry by entry. Absent: part of the expense since its creation. */
  mod?: Timestamp;
  at?: Partial<Record<DocPart, Timestamp>>;
}

/** A photo or a PDF attached to an expense. Only its description: the bytes are in their own store (see storage/Storage.ts). */
export interface Attachment {
  id: string;
  name: string;
  mime: string;
  /** Bytes, as kept on the device. */
  size: number;
  addedAt: Timestamp;
  /** The checklist entry it goes with, or "". An entry that no longer exists counts as none. */
  docId: string;
  mod?: Timestamp;
}

export interface Claim {
  id: string;
  date: Ymd;
  label: string;
  category: Category;
  /** Shopping only: the store (free text, grouped case- and accent-insensitively). */
  store: string;
  /** Health only: the practitioner (doctor, dentist…), free text, grouped case- and accent-insensitively. Optional. */
  practitioner: string;
  /** Optional free sub-category, for every family but health (e.g. "clothes", "hotel", "fuel"). */
  subcategory: string;
  /** Who the expense is for (a family member, a friend…), free text, grouped case- and accent-insensitively. Optional, any family. */
  beneficiary: string;
  /** Optional campaign or trip this expense belongs to (any family but health), free text, grouped case- and accent-insensitively. Budgets can follow it. */
  project: string;
  amount: Cents;
  ref: string;
  notes: string;
  archived: boolean;
  cancelled: boolean;
  // Shopping
  returnBy: Ymd;
  returnedDate: Ymd;
  tracking: string;
  refundMode: RefundMode;
  // Health
  needsRequest: boolean;
  claimBy: Ymd;
  sentDate: Ymd;
  log: JournalEntry[];
  mod: Timestamp;
  /** When each part of the expense last changed, and up to when the journal is reflected in it (see stamps.ts). Absent in older data. */
  at?: Partial<Record<InfoPart, Timestamp>> & { seen: Timestamp };
  items: Item[];
  /** Optional checklist of documents. Absent: none was ever made; an empty list: everything was removed (so that a merge does not bring it back). */
  docs?: DocEntry[];
  /** Optional files. Absent or empty: as for `docs`. */
  attachments?: Attachment[];
}

/** A spending limit: per month for a family (or for everything), or for a whole campaign / trip. */
export interface Budget {
  id: string;
  kind: "monthly" | "project";
  /** monthly: a family id or "all"; project: the campaign / trip name as typed. */
  scope: string;
  /** The limit, in cents. */
  amount: Cents;
  /** Last modification, for merges (the most recent version wins). */
  mod: Timestamp;
}

export const FREQUENCIES = ["weekly", "monthly", "quarterly", "yearly"] as const;
export type Frequency = (typeof FREQUENCIES)[number];

/**
 * An expense that repeats (health insurance premium, subscription…). The expenses it produces are ordinary
 * ones, created automatically on their dates, with a fixed id `rec:<id>:<date>` so that no window or device
 * can create the same one twice.
 */
export interface Recurring {
  id: string;
  label: string;
  /** Any category but a return (a return is a one-off). */
  category: Category;
  subcategory: string;
  beneficiary: string;
  project: string;
  amount: Cents;
  frequency: Frequency;
  /** First occurrence; the following ones keep its day of the month (or weekday). */
  start: Ymd;
  /** Last possible date, "" = no end. */
  end: Ymd;
  /**
   * Expenses are only created for dates from this one on. It is the first date when the model is created and moves
   * forward when the first date or the frequency is changed after expenses were created, or when a pause ends:
   * the past is never replayed.
   */
  from: Ymd;
  paused: boolean;
  mod: Timestamp;
}

/** Whole data set as stored and exported. */
export interface Doc {
  /** Of the data in memory, always 3; the one written in files depends on what they hold (`formatVersion`, data.ts). */
  version: 3;
  claims: Claim[];
  /** Spending limits. Absent in data written before budgets existed. */
  budgets?: Budget[];
  /** Expenses that repeat. Absent in data written before they existed. */
  recurring?: Recurring[];
  /** Permanently deleted claim (budget, recurring expense) ids → deletion time, so merges do not bring them back. */
  deleted: Record<string, Timestamp>;
}

export type ItemState =
  | "refused" | "received" | "gap" | "written_off" | "late" | "pending"
  /** The date has passed but no expected amount was ever entered: nothing to chase yet, an amount to fill in. */
  | "to_fill";

export type ClaimStatus =
  | "cancelled" | "to_return" | "late" | "gap" | "to_send"
  | "partial" | "pending" | "received" | "refused"
  /** Only waiting for an expected amount to be entered (see ItemState). */
  | "to_fill"
  /** No refund expected: the expense is only tracked. */
  | "no_refund";

export const DEFAULT_DELAY_DAYS: Record<Source, number> = {
  social_security: 7, mutuelle: 14, retailer: 14, grant: 30, other: 14,
};
export const REFUND_DAYS_AFTER_RETURN = 14;
export const CLAIM_DEADLINE_YEARS = 2;
export const RETURN_ALERT_DAYS = 7;
export const REQUEST_ALERT_DAYS = 30;
