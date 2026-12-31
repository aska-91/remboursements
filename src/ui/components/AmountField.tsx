import type { Ref } from "preact";
import { useId, useState } from "preact/hooks";
import { parseTypedAmount } from "../../domain/money";
import { strings } from "../strings";
import { AmountRead, ambiguity } from "./AmountRead";

interface Props {
  label: string;
  /** What is typed, kept as text until saving. */
  value: string;
  onInput: (v: string) => void;
  required?: boolean;
  /** Zero is refused as well (a payment received). */
  positive?: boolean;
  /** Show the error now (after a refused save), not only once the field has been left. */
  showError?: boolean;
  autofocus?: boolean;
  selectOnFocus?: boolean;
  inputRef?: Ref<HTMLInputElement>;
}

/** The reason an amount typed cannot be saved, or "" when it can. */
export function amountError(value: string, opts: { required?: boolean; positive?: boolean } = {}): string {
  const cents = parseTypedAmount(value);
  const unclear = ambiguity(value);
  if (unclear) return unclear;
  if (opts.positive) return cents == null || cents <= 0 ? strings.form.amountPositive : "";
  return cents == null || (opts.required && !value.trim()) ? strings.form.amountInvalid : "";
}

/**
 * An amount in euros. A text field, not `type="number"`: a number field drops the comma in an English
 * browser ("12,50" became 1,250.00) and changes with the mouse wheel.
 */
export function AmountField({ label, value, onInput, required, positive, showError, autofocus, selectOnFocus, inputRef }: Props) {
  const id = useId();
  const [left, setLeft] = useState(false);
  const wrong = amountError(value, { required, positive });
  const error = (showError || (left && value.trim() !== "")) && wrong;
  return (
    <div class="f-group">
      <label class="f">
        {label}
        <input type="text" inputMode="decimal" autoComplete="off" class="amount" maxLength={30} required={required} ref={inputRef} value={value} data-autofocus={autofocus ? "" : undefined}
          aria-invalid={error ? true : undefined} aria-describedby={error ? id : undefined}
          onFocus={(e) => { if (selectOnFocus) (e.target as HTMLInputElement).select(); }}
          onBlur={(e) => {
            // Leaving for a button (Save): a message appearing now would move the button away from under the finger.
            if (!((e as FocusEvent).relatedTarget as Element | null)?.closest?.("button")) setLeft(true);
          }}
          onInput={(e) => { setLeft(false); onInput((e.target as HTMLInputElement).value); }} />
      </label>
      <AmountRead value={value} />
      {error && <p id={id} class="form-error" role="alert">{error}</p>}
    </div>
  );
}
