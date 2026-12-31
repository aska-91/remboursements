/** Semicolon-separated with comma decimals, so it opens directly in a French Excel. */
export const SEP = ";";

/** Amount in cents → "12,50" */
export function num(cents: number): string {
  return (cents / 100).toFixed(2).replace(".", ",");
}

/** Quotes when needed; neutralises text that a spreadsheet would run as a formula. */
export function cell(v: string, isText = false): string {
  let s = v;
  if (isText && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
