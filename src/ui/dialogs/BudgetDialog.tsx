import { useState } from "preact/hooks";
import type { BudgetInput } from "../../domain/budget";
import { toCents, toEuros } from "../../domain/money";
import { GROUPS, type Budget } from "../../domain/types";
import { Dialog } from "../components/Dialog";
import { strings } from "../strings";

interface Props {
  /** The budget being edited; none for a new one. */
  budget?: Budget;
  /** Campaign / trip names already used by expenses. */
  projects: string[];
  onSave: (input: BudgetInput) => void;
  onClose: () => void;
}

export function BudgetDialog({ budget, projects, onSave, onClose }: Props) {
  const B = strings.budgets;
  const [kind, setKind] = useState<Budget["kind"]>(budget?.kind ?? "monthly");
  const [family, setFamily] = useState(budget?.kind === "monthly" ? budget.scope : "all");
  const [project, setProject] = useState(budget?.kind === "project" ? budget.scope : "");
  const [limit, setLimit] = useState(budget ? String(toEuros(budget.amount)) : "");
  const [error, setError] = useState("");
  const val = (f: (v: string) => void) => (e: Event) => { f((e.target as HTMLInputElement).value); setError(""); };

  const submit = (e: Event) => {
    e.preventDefault();
    const amount = toCents(limit);
    const scope = kind === "monthly" ? family : project.trim();
    if (!(amount > 0) || !scope) return setError(B.invalid);
    onSave({ kind, scope, amount });
    onClose();
  };

  return (
    <Dialog title={budget ? B.dialogEdit : B.dialogNew} onClose={onClose}>
      <form class="budget-form" onSubmit={submit}>
        <label class="f">
          {B.kind}
          <select value={kind} disabled={!!budget} onChange={(e) => setKind((e.target as HTMLSelectElement).value as Budget["kind"])}>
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
            <input type="text" maxLength={60} list="budget-projects" placeholder={B.projectPlaceholder} autoComplete="off" required data-autofocus value={project} onInput={val(setProject)} />
            <datalist id="budget-projects">{projects.map((p) => <option key={p} value={p} />)}</datalist>
          </label>
        )}
        <label class="f">
          {B.limit}
          <input type="text" inputMode="decimal" required value={limit} data-autofocus={kind === "monthly" ? "" : undefined} onInput={val(setLimit)} />
        </label>
        <p class="hint">{B.limitHint}</p>
        {error && <p class="error" role="alert">{error}</p>}
        <div class="row end">
          <button type="button" class="btn" onClick={onClose}>{strings.dialog.cancel}</button>
          <button type="submit" class="btn primary">{B.save}</button>
        </div>
      </form>
    </Dialog>
  );
}
