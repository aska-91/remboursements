import { useEffect, useRef } from "preact/hooks";
import { budgetAlerts, budgetStatuses, type BudgetStatus } from "../domain/budget";
import type { Budget, Claim, Group, Ymd } from "../domain/types";
import { getLang, strings } from "./strings";

/** The family, "all families" or the campaign / trip a budget is about. */
export function budgetName(b: Budget): string {
  if (b.kind === "project") return b.scope;
  return b.scope === "all" ? strings.budgets.allFamilies : strings.groups[b.scope as Group];
}

function monthLabel(month: string): string {
  return new Intl.DateTimeFormat(getLang(), { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-15T12:00:00Z`));
}

interface CardProps {
  s: BudgetStatus;
  onEdit: (b: Budget) => void;
  onDelete: (b: Budget) => void;
}

function BudgetCard({ s, onEdit, onDelete }: CardProps) {
  const B = strings.budgets;
  const name = budgetName(s.budget);
  const width = Math.min(100, Math.round(s.ratio * 100));
  return (
    <li class={`budget lvl-${s.level}`}>
      <div class="budget-head">
        <h4>{name}</h4>
        <span class={`pill b-${s.level}`}>{B.level[s.level]}</span>
      </div>
      <span class="bar" aria-hidden="true"><i style={{ width: `${width}%` }} /></span>
      <p class="budget-fig">
        <strong>{B.usage(s.spent, s.limit)}</strong> · {B.percent(s.spent > s.limit ? Math.ceil((s.spent * 100) / s.limit) : Math.floor((s.spent * 100) / s.limit))}
        <span class="budget-sub">{s.spent > s.limit ? B.over(s.spent - s.limit) : B.left(s.limit - s.spent)} · {B.count(s.count)}{s.upcoming > 0 ? ` · ${strings.upcomingPart(s.upcoming)}` : ""}</span>
      </p>
      <div class="row">
        <button type="button" class="btn small" aria-label={B.editAria(name)} onClick={() => onEdit(s.budget)}>{B.edit}</button>
        <button type="button" class="btn small" aria-label={B.removeAria(name)} onClick={() => onDelete(s.budget)}>{B.remove}</button>
      </div>
    </li>
  );
}

interface ViewProps {
  claims: Claim[];
  budgets: Budget[];
  today: Ymd;
  onAdd: () => void;
  onEdit: (b: Budget) => void;
  onDelete: (b: Budget) => void;
}

export function BudgetsView({ claims, budgets, today, onAdd, onEdit, onDelete }: ViewProps) {
  const B = strings.budgets;
  const all = budgetStatuses(claims, budgets, today);
  const title = useRef<HTMLHeadingElement>(null);
  // Arriving on this screen (a tab, or "See budgets"): start at its title.
  useEffect(() => title.current?.focus(), []);
  const monthly = all.filter((s) => s.budget.kind === "monthly");
  const projects = all.filter((s) => s.budget.kind === "project");
  return (
    <main class="main budgets">
      <div class="row spread">
        <h2 id="budgets-title" ref={title} tabIndex={-1}>{B.title}</h2>
        <button type="button" class="btn primary" onClick={onAdd}>{B.add}</button>
      </div>
      <p class="hint">{B.intro}</p>
      <section aria-labelledby="budgets-monthly">
        <h3 id="budgets-monthly">{B.monthlyTitle(monthLabel(today.slice(0, 7)))}</h3>
        {monthly.length ? (
          <ul class="budget-list">{monthly.map((s) => <BudgetCard key={s.budget.id} s={s} onEdit={onEdit} onDelete={onDelete} />)}</ul>
        ) : (
          <p class="empty-note">{B.emptyMonthly}</p>
        )}
      </section>
      <section aria-labelledby="budgets-projects">
        <h3 id="budgets-projects">{B.projectTitle}</h3>
        {projects.length ? (
          <ul class="budget-list">{projects.map((s) => <BudgetCard key={s.budget.id} s={s} onEdit={onEdit} onDelete={onDelete} />)}</ul>
        ) : (
          <p class="empty-note">{B.emptyProject}</p>
        )}
      </section>
    </main>
  );
}

/** Side panel of the tracking screen: only the budgets that are close to their limit or over it. */
export function BudgetAlerts({ claims, budgets, today, onSeeAll }: { claims: Claim[]; budgets: Budget[]; today: Ymd; onSeeAll: () => void }) {
  const B = strings.budgets;
  const alerts = budgetAlerts(budgetStatuses(claims, budgets, today));
  if (!alerts.length) return null;
  return (
    <section class="panel budget-alerts" aria-labelledby="budget-alerts-title">
      <h2 id="budget-alerts-title">{B.alertsTitle(alerts.length)}</h2>
      <ul class="alert-list">
        {alerts.map((s) => (
          <li key={s.budget.id} class={`alert ${s.level === "over" ? "s0" : "s1"}`}>
            <span class="txt">{B.alertLine(budgetName(s.budget), s.level as "near" | "over", s.spent, s.limit)}</span>
          </li>
        ))}
      </ul>
      <button type="button" class="btn small" onClick={onSeeAll}>{B.seeAll}</button>
    </section>
  );
}

