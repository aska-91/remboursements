import { useEffect, useRef } from "preact/hooks";
import { formatDate } from "../domain/dates";
import { addDays } from "../domain/dates";
import { claimIdFor, nextOccurrence, recurringIdOf } from "../domain/recurring";
import type { Claim, Recurring, Ymd } from "../domain/types";
import { groupOf } from "../domain/types";
import { strings } from "./strings";

/** Family and type, as shown under the name. */
function kind(r: Recurring): string {
  return groupOf(r.category) === "health" ? strings.categories[r.category] : strings.groups[groupOf(r.category)];
}

interface Props {
  recurring: Recurring[];
  claims: Claim[];
  today: Ymd;
  onAdd: () => void;
  onEdit: (r: Recurring) => void;
  onPause: (r: Recurring) => void;
  onDelete: (r: Recurring) => void;
}

export function RecurringView({ recurring, claims, today, onAdd, onEdit, onPause, onDelete }: Props) {
  const R = strings.recurring;
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus(), []);
  const ids = new Set(claims.map((c) => c.id));
  const created = new Map<string, number>();
  for (const c of claims) {
    const id = recurringIdOf(c.id);
    if (id) created.set(id, (created.get(id) ?? 0) + 1);
  }
  const sorted = [...recurring].sort((a, b) => Number(a.paused) - Number(b.paused) || a.label.localeCompare(b.label));
  return (
    <main class="main budgets">
      <div class="row spread">
        <h2 id="recurring-title" ref={title} tabIndex={-1}>{R.title}</h2>
        <button type="button" class="btn primary" onClick={onAdd}>{R.add}</button>
      </div>
      <p class="hint">{R.intro}</p>
      {sorted.length ? (
        <ul class="budget-list">
          {sorted.map((r) => {
            // Today's date is shown until its expense exists; after that, the one that follows.
            const next = r.paused ? "" : nextOccurrence(r, ids.has(claimIdFor(r, today)) ? addDays(today, 1) : today);
            const n = created.get(r.id) ?? 0;
            return (
              <li key={r.id} class={`budget ${r.paused ? "lvl-paused" : "lvl-ok"}`}>
                <div class="budget-head">
                  <h3>{r.label}</h3>
                  {r.paused ? <span class="pill b-paused">{R.paused}</span> : !next && <span class="pill b-paused">{R.ended}</span>}
                </div>
                <p class="budget-fig">
                  <strong>{R.amountPer(r.amount, R.frequency[r.frequency])}</strong>
                  <span class="budget-sub">{kind(r)}{r.beneficiary ? ` · ${r.beneficiary}` : ""}</span>
                  <span class="budget-sub">
                    {R.since(formatDate(r.start))}{r.end ? ` ${R.until(formatDate(r.end))}` : ""}{next ? ` · ${R.next(formatDate(next))}` : ""}{n ? ` · ${R.createdCount(n)}` : ""}
                  </span>
                </p>
                <div class="row">
                  <button type="button" class="btn small" aria-label={R.editAria(r.label)} onClick={() => onEdit(r)}>{R.edit}</button>
                  <button type="button" class="btn small" aria-label={r.paused ? R.resumeAria(r.label) : R.pauseAria(r.label)} onClick={() => onPause(r)}>{r.paused ? R.resume : R.pause}</button>
                  <button type="button" class="btn small" aria-label={R.removeAria(r.label)} onClick={() => onDelete(r)}>{R.remove}</button>
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <p class="empty-note">{R.empty}</p>
      )}
    </main>
  );
}
