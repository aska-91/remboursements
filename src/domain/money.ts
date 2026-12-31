import type { Cents } from "./types";
import { getLang, type Lang } from "./locale";

const formats = {
  en: new Intl.NumberFormat("en-IE", { style: "currency", currency: "EUR" }),
  fr: new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }),
};

/** Euros (possibly fractional, possibly a string with "," or ".") → integer cents. */
export function toCents(euros: number | string): Cents {
  const n = typeof euros === "string" ? Number(euros.trim().replace(",", ".")) : euros;
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

export function toEuros(c: Cents): number {
  return c / 100;
}

/** 1250 → "€12.50" in English, "12,50 €" in French, with the no-break spaces that keep an amount on one line. */
export function formatMoney(c: Cents): string {
  return formats[getLang()].format(c / 100);
}

/** Same with ordinary spaces, for text that is stored (journal) and later searched or exported. */
export function plainMoney(c: Cents): string {
  return formatMoney(c).replace(/[\u00a0\u202f]/g, " ");
}

/** The largest amount accepted when typing (10 million euros), in cents. */
export const MAX_TYPED: Cents = 1_000_000_000;
/** The largest limit accepted for a budget. */
export const MAX_BUDGET: Cents = MAX_TYPED;

/** Whole euros: digits, or groups of three with one and the same separator ("1 500", "1.500", "1,500,000"). */
const WHOLE = String.raw`(\d+|[1-9]\d{0,2}(?:([ .,])\d{3})(?:\2\d{3})*)`;
/** The decimal mark comes last, with one or two digits. */
const AMOUNT = new RegExp(String.raw`^${WHOLE}(?:([.,])(\d{1,2}))?$`);
/** The euro sign as the decimal mark: "12€50". */
const EURO_MARK = new RegExp(String.raw`^${WHOLE}(€)(\d{1,2})$`);

/** One group of three after what is the decimal mark of the language: "12,500" in French, "12.500" in English. */
const LONE_GROUP: Record<Lang, RegExp> = { en: /^([1-9]\d{0,2})\.(\d{3})$/, fr: /^([1-9]\d{0,2}),(\d{3})$/ };

/** Without the spaces around it nor a euro sign at one end. */
function bare(text: string): string {
  const s = text.replace(/[\s\u00a0\u202f]+/g, " ").trim().replace(/ ?€ ?/g, "€");
  return s.startsWith("€") ? s.slice(1) : s.endsWith("€") ? s.slice(0, -1) : s;
}

function read(text: string, lang: Lang): { cents: Cents; grouped: boolean } | null {
  const s = bare(text);
  if (LONE_GROUP[lang].test(s)) return null;
  const euroFirst = /^[\s\u00a0\u202f]*€/.test(text);
  const m = (euroFirst ? null : EURO_MARK.exec(s)) ?? AMOUNT.exec(s.replace(/^([.,])(?=\d{1,2}$)/, "0$1").replace(/(\d)[.,]$/, "$1"));
  // The same separator cannot be both ("1,500,50").
  if (!m || (m[2] && m[2] === m[3])) return null;
  const cents = Number(m[1]!.replace(/[ .,]/g, "")) * 100 + (m[4] ? Number(m[4].padEnd(2, "0")) : 0);
  return Number.isSafeInteger(cents) ? { cents, grouped: !!m[2] } : null;
}

/**
 * Reads an amount typed by a person: "1500", "1 500,50", "1,500.50", "€12,5", "12€50".
 * One or two digits after a point or a comma are cents. Groups of three are thousands, except a single one after the
 * decimal mark of the language ("12,500" in French, "12.500" in English), which may be a slip for 12.50: refused.
 * A space only separates thousands. Returns null when the text is not an amount, or could be read in two ways
 * ("12 50", "12,5055", "0,125", "1,500,50"). Fields show what was understood when thousands were read (`understood`).
 */
export function parseAmount(text: string, lang: Lang = getLang()): Cents | null {
  return read(text, lang)?.cents ?? null;
}

/** The amount read, when a thousands separator was: worth showing, one digit too many would make it a thousand times larger. */
export function understood(text: string): Cents | null {
  const x = read(text, getLang());
  return x?.grouped && x.cents <= MAX_TYPED ? x.cents : null;
}

/** "12,500" in French, "12.500" in English: the two ways it could have been meant, to say what to type. */
export function ambiguousAmount(text: string): { thousands: string; decimals: string } | null {
  const lang = getLang();
  const m = LONE_GROUP[lang].exec(bare(text));
  if (!m) return null;
  return lang === "fr" ? { thousands: `${m[1]}\u00a0${m[2]}`, decimals: `${m[1]},${m[2]!.slice(0, 2)}` } : { thousands: `${m[1]},${m[2]}`, decimals: `${m[1]}.${m[2]!.slice(0, 2)}` };
}

/** Reads an amount field: nothing typed is 0, and null is something that is not an amount (or an absurdly large one). */
export function parseTypedAmount(text: string): Cents | null {
  if (!text.trim()) return 0;
  const cents = parseAmount(text);
  return cents != null && cents <= MAX_TYPED ? cents : null;
}
