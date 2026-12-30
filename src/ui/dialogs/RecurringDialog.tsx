import { useState } from "preact/hooks";
import { parseAmount, toEuros, MAX_BUDGET } from "../../domain/money";
import type { RecurringInput } from "../../domain/recurring";
import { SHOP_CATEGORY, FREQUENCIES, GROUPS, categoriesOf, groupOf, type Frequency, type Group, type Recurring, type Ymd } from "../../domain/types";
import { isValidYmd } from "../../domain/dates";
import { Dialog } from "../components/Dialog";
import { strings } from "../strings";

interface Props {
  /** The recurring expense being edited; none for a new one. */
  recurring?: Recurring;
  today: Ymd;
  /** Throws when the input is refused. */
  onSave: (input: RecurringInput) => void;
  onClose: () => void;
}

export function RecurringDialog({ recurring, today, onSave, onClose }: Props) {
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
  const [error, setError] = useState("");
  const val = (f: (v: string) => void) => (e: Event) => { f((e.target as HTMLInputElement).value); setError(""); };
  const types = categoriesOf(group).filter((c) => c !== SHOP_CATEGORY);
  const health = group === "health";

  const changeGroup = (g: Group) => {
    setGroup(g);
    setCategory(categoriesOf(g).filter((c) => c !== SHOP_CATEGORY)[0]!);
    setError("");
  };

  const submit = (e: Event) => {
    e.preventDefault();
    const cents = parseAmount(amount);
    if (!label.trim()) return setError(R.invalidLabel);
    if (cents == null || cents <= 0 || cents > MAX_BUDGET) return setError(R.invalidAmount);
    if (!isValidYmd(start) || (end && !isValidYmd(end))) return setError(R.invalidDates);
    try {
      onSave({ id: recurring?.id, label, category, subcategory: health ? "" : subcategory, beneficiary, project: health ? "" : project, amount: cents, frequency, start, end });
    } catch {
      return setError(R.invalidDates);
    }
    onClose();
  };

  return (
    <Dialog title={recurring ? R.dialogEdit : R.dialogNew} onClose={onClose}>
      <form class="budget-form" onSubmit={submit}>
        <label class="f">
          {R.label}
          <input type="text" required maxLength={120} placeholder={R.labelPlaceholder} autoComplete="off" data-autofocus value={label} onInput={val(setLabel)} />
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
          <input type="text" inputMode="decimal" required value={amount} aria-invalid={error ? true : undefined} onInput={val(setAmount)} />
        </label>
        <label class="f">
          {R.frequencyLabel}
          <select value={frequency} onChange={(e) => setFrequency((e.target as HTMLSelectElement).value as Frequency)}>
            {FREQUENCIES.map((f) => <option key={f} value={f}>{R.frequency[f]}</option>)}
          </select>
        </label>
        <div class="grid2">
          <label class="f">{R.start}<input type="date" required min="1950-01-01" max="2149-12-31" value={start} onInput={val(setStart)} /></label>
          <label class="f">{R.end}<input type="date" min="1950-01-01" max="2149-12-31" value={end} onInput={val(setEnd)} /></label>
        </div>
        <p class="hint">{R.startHint}</p>
        {!health && (
          <label class="f">
            {strings.form.subcategory}
            <input type="text" maxLength={60} list="rec-subcategories" placeholder={strings.form.subcategoryPlaceholders[group]} autoComplete="off" value={subcategory} onInput={val(setSubcategory)} />
            <datalist id="rec-subcategories">{strings.form.suggestions[group as Exclude<Group, "health">].map((s) => <option key={s} value={s} />)}</datalist>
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
        {error && <p class="form-error" role="alert">{error}</p>}
        <div class="row end">
          <button type="button" class="btn" onClick={onClose}>{strings.dialog.cancel}</button>
          <button type="submit" class="btn primary">{R.save}</button>
        </div>
      </form>
    </Dialog>
  );
}
