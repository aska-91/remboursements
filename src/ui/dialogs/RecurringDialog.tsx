import { useState } from "preact/hooks";
import { parseAmount, toEuros, MAX_BUDGET } from "../../domain/money";
import type { RecurringInput } from "../../domain/recurring";
import { SHOP_CATEGORY, FREQUENCIES, GROUPS, categoriesOf, groupOf, type FreeGroup, type Frequency, type Group, type Recurring, type Ymd } from "../../domain/types";
import { isValidYmd, MAX_DATE, MIN_DATE } from "../../domain/dates";
import { Dialog } from "../components/Dialog";
import { ClockRefused } from "../clockRefused";
import { strings } from "../strings";
import { AmountRead, ambiguity } from "../components/AmountRead";
import { useFormError } from "../formError";

interface Props {
  /** The recurring expense being edited; none for a new one. */
  recurring?: Recurring;
  today: Ymd;
  /** Throws when the input is refused. */
  onSave: (input: RecurringInput) => void;
  /** How many expenses saving would create right now (dates up to today). */
  preview: (input: RecurringInput) => number;
  onClose: () => void;
}

/** Above this many expenses at once, saving needs an explicit confirmation. */
const MANY = 12;

export function RecurringDialog({ recurring, today, onSave, preview, onClose }: Props) {
  const R = strings.recurring;
  const [label, setLabel] = useState(recurring?.label ?? "");
  const [group, setGroup] = useState<Group>(recurring ? groupOf(recurring.category) : "health");
  const [category, setCategory] = useState(recurring?.category ?? "insurance");
  const [amount, setAmount] = useState(recurring ? String(toEuros(recurring.amount)) : "");
  const [frequency, setFrequency] = useState<Frequency>(recurring?.frequency ?? "monthly");
  const [start, setStart] = useState<Ymd>(recurring?.start ?? today);
  const [end, setEnd] = useState<Ymd>(recurring?.end ?? "");
  const [subcategory, setSubcategory] = useState(recurring?.subcategory ?? "");
  const [beneficiary, setBeneficiary] = useState(recurring?.beneficiary ?? "");
  const [project, setProject] = useState(recurring?.project ?? "");
  const [error, setError, tries] = useFormError();
  const [errorField, setErrorField] = useState<"label" | "amount" | "dates" | "">("");
  /** The number of expenses accepted: another number is asked again. */
  const [confirmed, setConfirmed] = useState(0);
  const fail = (field: typeof errorField, message: string) => { setErrorField(field); setError(message); };
  const val = (f: (v: string) => void) => (e: Event) => { f((e.target as HTMLInputElement).value); setError(""); setErrorField(""); setConfirmed(0); };
  const cents = parseAmount(amount);
  const draft: RecurringInput | null =
    label.trim() && cents != null && cents > 0 && cents <= MAX_BUDGET && isValidYmd(start) && (!end || isValidYmd(end))
      ? { id: recurring?.id, label, category, subcategory: group === "health" ? "" : subcategory, beneficiary, project: group === "health" ? "" : project, amount: cents, frequency, start, end }
      : null;
  const count = (d: RecurringInput) => { try { return preview(d); } catch { return 0; } };
  const willCreate = draft ? count(draft) : 0;
  const types = categoriesOf(group).filter((c) => c !== SHOP_CATEGORY);
  const health = group === "health";

  const changeGroup = (g: Group) => {
    setGroup(g);
    setCategory(categoriesOf(g).filter((c) => c !== SHOP_CATEGORY)[0]!);
    setError("");
  };

  const submit = (e: Event) => {
    e.preventDefault();
    if (!label.trim()) return fail("label", R.invalidLabel);
    if (cents == null || cents <= 0 || cents > MAX_BUDGET) return fail("amount", ambiguity(amount) || R.invalidAmount);
    if (!draft) return fail("dates", R.invalidDates);
    // Counted again: the clock may have been put right since the form was drawn.
    const many = count(draft);
    if (many > MANY && confirmed !== many) return fail("dates", R.preview(many));
    try {
      onSave(draft);
    } catch (e) {
      return e instanceof ClockRefused ? fail("", strings.clock.refused) : fail("dates", R.invalidDates);
    }
    onClose();
  };

  return (
    <Dialog size="wide" title={recurring ? R.dialogEdit : R.dialogNew} onClose={onClose}>
      <form class="budget-form" onSubmit={submit}>
        <label class="f">
          {R.label}
          <input type="text" required maxLength={120} placeholder={R.labelPlaceholder} autoComplete="off" data-autofocus value={label} aria-invalid={errorField === "label" ? true : undefined} aria-describedby={errorField === "label" ? "rec-error" : undefined} onInput={val(setLabel)} />
        </label>
        <label class="f">
          {R.family}
          <select value={group} onChange={(e) => changeGroup((e.target as HTMLSelectElement).value as Group)}>
            {GROUPS.map((g) => <option key={g} value={g}>{strings.groups[g]}</option>)}
          </select>
        </label>
        {health && (
          <label class="f">
            {R.type}
            <select value={category} onChange={(e) => setCategory((e.target as HTMLSelectElement).value as typeof category)}>
              {types.map((c) => <option key={c} value={c}>{strings.categories[c]}</option>)}
            </select>
          </label>
        )}
        <label class="f">
          {R.amount}
          <input type="text" inputMode="decimal" required value={amount} aria-invalid={errorField === "amount" ? true : undefined} aria-describedby={errorField === "amount" ? "rec-error" : undefined} onInput={val(setAmount)} />
        </label>
        <AmountRead value={amount} />
        <label class="f">
          {R.frequencyLabel}
          <select value={frequency} onChange={(e) => setFrequency((e.target as HTMLSelectElement).value as Frequency)}>
            {FREQUENCIES.map((f) => <option key={f} value={f}>{R.frequency[f]}</option>)}
          </select>
        </label>
        <div class="grid2">
          <label class="f">{R.start}<input type="date" required min={MIN_DATE} max={MAX_DATE} value={start} aria-invalid={errorField === "dates" ? true : undefined} aria-describedby={errorField === "dates" ? "rec-error" : undefined} onInput={val(setStart)} /></label>
          <label class="f">{R.end}<input type="date" min={MIN_DATE} max={MAX_DATE} value={end} onInput={val(setEnd)} /></label>
        </div>
        <p class="hint">{R.startHint}</p>
        {recurring?.end && recurring.end < today && (!end || end > recurring.end) && <p class="hint" role="status">{R.goesOnHint}</p>}
        {willCreate > 0 && <p class={willCreate > MANY ? "form-error" : "hint"} role="status">{R.preview(willCreate)}</p>}
        {willCreate > MANY && (
          <label class="chk">
            <input type="checkbox" checked={confirmed === willCreate} onChange={(e) => { setConfirmed((e.target as HTMLInputElement).checked ? willCreate : 0); setError(""); }} /> {R.confirmMany(willCreate)}
          </label>
        )}
        {!health && (
          <label class="f">
            {strings.form.subcategory}
            <input type="text" maxLength={60} list="rec-subcategories" placeholder={strings.form.subcategoryPlaceholders[group]} autoComplete="off" value={subcategory} onInput={val(setSubcategory)} />
            <datalist id="rec-subcategories">{strings.form.suggestions[group as FreeGroup].map((s) => <option key={s} value={s} />)}</datalist>
          </label>
        )}
        <label class="f">
          {strings.form.beneficiary}
          <input type="text" maxLength={60} placeholder={strings.form.beneficiaryPlaceholder} autoComplete="off" value={beneficiary} onInput={val(setBeneficiary)} />
        </label>
        {!health && (
          <label class="f">
            {strings.form.project}
            <input type="text" maxLength={60} placeholder={strings.form.projectPlaceholder} autoComplete="off" value={project} onInput={val(setProject)} />
          </label>
        )}
        {error && <p key={tries} id="rec-error" class="form-error" role="alert">{error}</p>}
        <div class="row end">
          <button type="button" class="btn" onClick={onClose}>{strings.dialog.cancel}</button>
          <button type="submit" class="btn primary">{R.save}</button>
        </div>
      </form>
    </Dialog>
  );
}
