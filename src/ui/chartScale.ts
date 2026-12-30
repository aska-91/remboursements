import { getLang } from "./strings";

/** Rounds up to 1, 2 or 5 times a power of ten, so the scale has round numbers. */
export function niceMax(cents: number, fallback = 100): number {
  if (cents <= 0) return fallback;
  const p = 10 ** Math.floor(Math.log10(cents));
  const n = cents / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}

/** "€1.5K" / "1,5 k€": short amounts for chart axes, so that they always fit in the margin. */
export const compactMoney = (cents: number) =>
  new Intl.NumberFormat(getLang() === "fr" ? "fr-FR" : "en-IE", { style: "currency", currency: "EUR", notation: "compact", maximumFractionDigits: 1 })
    .format(cents / 100)
    .replace(/[\u00a0\u202f]/g, " ");
