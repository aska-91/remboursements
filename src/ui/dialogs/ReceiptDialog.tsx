import { useRef, useState } from "preact/hooks";
import type { Claim, Item, Ymd } from "../../domain/types";
import { gapAfterReceipt, suggestedReceipt } from "../../domain/actions";
import { gap } from "../../domain/status";
import { parseTypedAmount, toEuros } from "../../domain/money";
import { AmountField, amountError } from "../components/AmountField";
import { Dialog } from "../components/Dialog";
import { MAX_DATE, MIN_DATE } from "../../domain/dates";
import { strings } from "../strings";
import { useFormError } from "../formError";

interface Props {
  claim: Claim;
  item: Item;
  today: Ymd;
  /** False when nothing was recorded because the clock is wrong: the window stays open with what was typed. */
  onOk: (amount: number, date: Ymd, writeOff: boolean) => boolean;
  onClose: () => void;
}

/** Records a payment. If the amount is short, offers to accept the rest as out-of-pocket. */
export function ReceiptDialog({ claim, item, today, onOk, onClose }: Props) {
  const topUp = item.received != null;
  const [amount, setAmount] = useState(() => { const s = suggestedReceipt(item); return s ? String(toEuros(s)) : ""; });
  const [refused, setRefused] = useState(false);
  const [error, setError, tries] = useFormError();
  const amountInput = useRef<HTMLInputElement>(null);
  const [date, setDate] = useState(today);
  const [writeOff, setWriteOff] = useState(false);
  const cents = parseTypedAmount(amount);
  // Nothing is said about what is missing while the amount cannot be read.
  const missing = cents == null ? 0 : gapAfterReceipt(item, cents);
  const d = strings.dialog;
  const source = strings.sources[item.source];
  return (
    <Dialog
      title={topUp ? d.topUpTitle : d.receivedTitle}
      info={topUp ? d.topUpInfo(claim.label, source, gap(item)) : d.receivedInfo(claim.label, source, item.expected)}
      onClose={onClose}
    >
      <form
        class="stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (cents == null || amountError(amount, { positive: true })) {
            setRefused(true);
            amountInput.current?.focus();
            return;
          }
          if (!onOk(cents, date, missing > 0 && writeOff)) return setError(strings.clock.refused);
          onClose();
        }}
      >
        <div class="grid2">
          <AmountField label={d.amountReceived} required positive autofocus selectOnFocus inputRef={amountInput} value={amount} onInput={setAmount} showError={refused} />
          <label class="f">
            {d.receivedDate}
            <input type="date" required min={MIN_DATE} max={MAX_DATE} value={date} onInput={(e) => setDate((e.target as HTMLInputElement).value)} />
          </label>
        </div>
        {missing > 0 && (
          <>
            <p class="hint warn" role="status">{d.stillMissing(missing)}</p>
            <label class="chk">
              <input type="checkbox" checked={writeOff} onChange={(e) => setWriteOff((e.target as HTMLInputElement).checked)} />
              <span>{d.writeOffCheckbox}</span>
            </label>
          </>
        )}
        {error && <p key={tries} class="form-error" role="alert">{error}</p>}
        <div class="row end">
          <button type="button" class="btn" onClick={onClose}>{d.cancel}</button>
          <button type="submit" class="btn primary">{d.ok}</button>
        </div>
      </form>
    </Dialog>
  );
}
