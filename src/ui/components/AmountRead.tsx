import { ambiguousAmount, formatMoney, understood } from "../../domain/money";
import { strings } from "../strings";

/** What was understood when thousands were typed ("= €12,500.00"). Always in the page, empty otherwise, so that it is read out when it appears. */
export function AmountRead({ value }: { value: string }) {
  const cents = understood(value);
  return <span class="hint amount-read" aria-live="polite">{cents == null ? "" : `= ${formatMoney(cents)}`}</span>;
}

/** What to type instead of an amount that could be read in two ways, or "". */
export function ambiguity(value: string): string {
  const a = ambiguousAmount(value);
  return a ? strings.form.amountAmbiguous(a.thousands, a.decimals) : "";
}
