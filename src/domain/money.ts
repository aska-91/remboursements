import type { Cents } from "./types";
import { getLang } from "./locale";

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

/**
 * Reads an amount typed by a person: "1500", "1 500,50", "1,500.50", "€12,5", "12€50".
 * One or two digits after a point or a comma are cents. Three digits after a separator are always thousands, so
 * "1.250" and "12,505" are 1,250 and 12,505 euros: an amount has no thousandths. A space only separates thousands.
 * Returns null when the text is not an amount, or could be read in two ways ("12 50", "12,5055", "0,125", "1,500,50").
 */
export function parseAmount(text: string): Cents | null {
  let s = text.replace(/[\s\u00a0\u202f]+/g, " ").trim().replace(/ ?€ ?/g, "€");
  let m = EURO_MARK.exec(s);
  if (!m) {
    if (s.startsWith("€")) s = s.slice(1);
    else if (s.endsWith("€")) s = s.slice(0, -1);
    m = AMOUNT.exec(s.replace(/^([.,])(?=\d{1,2}$)/, "0$1").replace(/(\d)[.,]$/, "$1"));
  }
  // The same separator cannot be both ("1,500,50").
  if (!m || (m[2] && m[2] === m[3])) return null;
  const cents = Number(m[1]!.replace(/[ .,]/g, "")) * 100 + (m[4] ? Number(m[4].padEnd(2, "0")) : 0);
  return Number.isSafeInteger(cents) ? cents : null;
}

/** Reads an amount field: nothing typed is 0, and null is something that is not an amount (or an absurdly large one). */
export function parseTypedAmount(text: string): Cents | null {
  if (!text.trim()) return 0;
  const cents = parseAmount(text);
  return cents != null && cents <= MAX_TYPED ? cents : null;
}
