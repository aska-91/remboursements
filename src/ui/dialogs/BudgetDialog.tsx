import { useState } from "preact/hooks";
import type { BudgetInput } from "../../domain/budget";
import { parseAmount, toEuros } from "../../domain/money";
import { MAX_BUDGET } from "../../domain/money";
import { GROUPS, type Budget } from "../../domain/types";
import { Dialog } from "../components/Dialog";
import { whyRefused } from "../clockRefused";
import { strings } from "../strings";
import { AmountRead, ambiguity } from "../components/AmountRead";
import { useFormError } from "../formError";

interface Props {
  /** The budget being edited; none for a new one. */
  budget?: Budget;
  /** Campaign / trip names already used by expenses. */
  projects: string[];
  /** Throws with a message when the budget cannot be saved (e.g. another budget already covers that campaign). */
  onSave: (input: BudgetInput) => void;
  onClose: () => void;
}

export function BudgetDialog({ budget, projects, onSave, onClose }: Props) {
  const B = strings.budgets;
  const [kind, setKind] = useState<Budget["kind"]>(budget?.kind ?? "monthly");
  const [family, setFamily] = useState(budget?.kind === "monthly" ? budget.scope : "all");
  const [project, setProject] = useState(budget?.kind === "project" ? budget.scope : "");
  const [limit, setLimit] = useState(budget ? String(toEuros(budget.amount)) : "");
  const [error, setError, tries] = useFormError();
  const val = (f: (v: string) => void) => (e: Event) => { f((e.target as HTMLInputElement).value); setError(""); };

  const submit = (e: Event) => {
    e.preventDefault();
    const amount = parseAmount(limit);
    const scope = kind === "monthly" ? family : project.trim();
    if (!scope) return setError(B.invalidProject);
    if (amount == null || amount <= 0 || amount > MAX_BUDGET) return setError(ambiguity(limit) || B.invalidLimit);
    try {
      onSave({ id: budget?.id, kind, scope, amount });
    } catch (e) {
      return setError(whyRefused(e, B.duplicate));
    }
    onClose();
  };

  return (
    <Dialog size="wide" title={budget ? B.dialogEdit : B.dialogNew} onClose={onClose}>
      <form class="budget-form" onSubmit={submit}>
        <label class="f">
          {B.kind}
          <select value={kind} disabled={!!budget} data-autofocus={budget ? undefined : ""} onChange={(e) => setKind((e.target as HTMLSelectElement).value as Budget["kind"])}>
            <option value="monthly">{B.kindMonthly}</option>
            <option value="project">{B.kindProject}</option>
          </select>
        </label>
        {kind === "monthly" ? (
          <label class="f">
            {B.family}
            <select value={family} disabled={!!budget} onChange={(e) => setFamily((e.target as HTMLSelectElement).value)}>
              <option value="all">{B.allFamilies}</option>
              {GROUPS.map((g) => <option key={g} value={g}>{strings.groups[g]}</option>)}
            </select>
          </label>
        ) : (
          <label class="f">
            {B.project}
            <input type="text" maxLength={60} list="budget-projects" placeholder={B.projectPlaceholder} autoComplete="off" required value={project} onInput={val(setProject)} aria-invalid={error && error !== strings.clock.refused ? true : undefined} />
            <datalist id="budget-projects">{projects.map((p) => <option key={p} value={p} />)}</datalist>
          </label>
        )}
        <label class="f">
          {B.limit}
          <input type="text" inputMode="decimal" required value={limit} data-autofocus={budget ? "" : undefined} aria-invalid={error && error !== strings.clock.refused ? true : undefined} onInput={val(setLimit)} />
        </label>
        <AmountRead value={limit} />
        <p class="hint">{B.limitHint}</p>
        {error && <p key={tries} class="form-error" role="alert">{error}</p>}
        <div class="row end">
          <button type="button" class="btn" onClick={onClose}>{strings.dialog.cancel}</button>
          <button type="submit" class="btn primary">{B.save}</button>
        </div>
      </form>
    </Dialog>
  );
}
