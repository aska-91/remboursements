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

/**
 * Reads an amount typed by a person: "1500", "1 500,50", "1,500.50", "1.500", "€12,5".
 * A separator followed by exactly three digits is a thousands separator; the last one followed by one or two digits is the decimal mark.
 * Returns null when the text is not an amount.
 */
export function parseAmount(text: string): Cents | null {
  const s = text.replace(/[€\s\u00a0\u202f]/g, "").replace(/^([.,])/, "0$1").replace(/(\d)[.,]$/, "$1");
  const m = s.match(/^(\d{1,3}(?:[.,]\d{3})+|\d+)(?:[.,](\d{1,2}))?$/);
  if (!m) return null;
  if (/^0[.,]\d{3}$/.test(s)) return null; // "0,125" is a fraction of a cent, not 125 euros
  const whole = Number(m[1]!.replace(/[.,]/g, ""));
  const cents = whole * 100 + (m[2] ? Number(m[2].padEnd(2, "0")) : 0);
  return Number.isSafeInteger(cents) ? cents : null;
}

/** Reads an amount field: nothing typed is 0, and null is something that is not an amount (or an absurdly large one). */
export function parseTypedAmount(text: string): Cents | null {
  if (!text.trim()) return 0;
  const cents = parseAmount(text);
  return cents != null && cents <= MAX_TYPED ? cents : null;
}
