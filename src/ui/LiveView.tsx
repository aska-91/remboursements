import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { formatMoney, parseTypedAmount } from "../domain/money";
import { liveSummary, type LiveScope, type LiveSummary, type QuickInput } from "../domain/live";
import { normKey, subcategoryChoices } from "../domain/report";
import { compactMoney, niceMax } from "./chartScale";
import { GROUPS, type Budget, type Claim, type Group, type Ymd } from "../domain/types";
import { formatDate } from "../domain/dates";
import { kindLabel } from "./labels";
import { whyRefused } from "./clockRefused";
import { getLang, strings } from "./strings";
import { AmountRead, ambiguity } from "./components/AmountRead";
import { useFormError } from "./formError";

const monthName = (month: string) =>
  new Intl.DateTimeFormat(getLang(), { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-15T12:00:00Z`));

const H = 200;
const L = 48;
const R = 10;
const T = 12;
const B = 26;

/** Running total of this month against last month. Hand-drawn SVG; the figures are repeated in a table for screen readers. */
function LiveChart({ s }: { s: LiveSummary }) {
  const V = strings.live;
  // Drawn at the real width of the box, so the text keeps its size on a phone and on a computer.
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setWidth(Math.max(260, el.clientWidth));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const o = new ResizeObserver(measure);
    o.observe(el);
    return () => o.disconnect();
  }, []);
  const W = width;
  const max = niceMax(Math.max(...s.days.map((d) => Math.max(d.current ?? 0, d.previous ?? 0)), 0), 1000);
  const n = s.days.length;
  const x = (day: number) => L + ((day - 1) / Math.max(1, n - 1)) * (W - L - R);
  const y = (cents: number) => T + (H - T - B) - (cents / max) * (H - T - B);
  const line = (pick: (d: LiveSummary["days"][number]) => number | null) =>
    s.days.flatMap((d) => (pick(d) == null ? [] : [`${x(d.day).toFixed(1)},${y(pick(d)!).toFixed(1)}`])).join(" ");
  const last = s.days.filter((d) => d.current != null).at(-1);
  const ticks = [0, max / 2, max];
  const xTicks = (W < 420 ? [1, 10, 20, n] : [1, 5, 10, 15, 20, 25, n]).filter((d, i, a) => d <= n && a.indexOf(d) === i);
  return (
    <section class="panel chart-panel" aria-labelledby="live-chart-title">
      <h3 class="section-title" id="live-chart-title">{V.chartTitle}</h3>
      <ul class="legend" aria-hidden="true">
        <li><span class="swatch cost" />{V.thisMonth}</li>
        <li><span class="swatch live-prev" />{V.lastMonth}</li>
      </ul>
      <div ref={box}>
      <svg class="chart live-chart" viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label={V.chartLabel(monthName(s.month), monthName(s.previousMonth))}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={L - 4} x2={W - R} y1={y(t)} y2={y(t)} class="grid" />
            <text x={L - 8} y={y(t) + 4} text-anchor="end" class="axis">{compactMoney(t)}</text>
          </g>
        ))}
        {xTicks.map((d) => <text key={d} x={x(d)} y={H - 8} text-anchor="middle" class="axis">{d}</text>)}
        <polyline class="live-line prev" fill="none" points={line((d) => d.previous)} />
        <polyline class="live-line cur" fill="none" points={line((d) => d.current)} />
        {last && <circle class="live-dot" cx={x(last.day)} cy={y(last.current!)} r={4} />}
      </svg>
      </div>
      <div class="sr-only"><table>
        <caption>{V.chartTitle}</caption>
        <thead><tr><th scope="col">{V.day}</th><th scope="col">{V.thisMonth}</th><th scope="col">{V.lastMonth}</th></tr></thead>
        <tbody>
          {s.days.map((d) => (
            <tr key={d.day}>
              <th scope="row">{d.day}</th>
              <td>{d.current == null ? "" : formatMoney(d.current)}</td>
              <td>{d.previous == null ? "" : formatMoney(d.previous)}</td>
            </tr>
          ))}
        </tbody>
      </table></div>
    </section>
  );
}

interface QuickProps {
  group: Exclude<Group, "health">;
  claims: Claim[];
  /** Paid so far this month, for the confirmation. */
  paid: number;
  /** Throws when the entry is refused. */
  onAdd: (q: QuickInput) => void;
}

/** Amount first: the form is made to add an everyday expense in a few seconds, and stays ready for the next one. */
function QuickEntry({ group, claims, paid, onAdd }: QuickProps) {
  const V = strings.live;
  const [amount, setAmount] = useState("");
  const [sub, setSub] = useState("");
  const [label, setLabel] = useState("");
  const [who, setWho] = useState("");
  const [error, setError, tries] = useFormError();
  /** What was just added: stays on screen (the toast goes away, and a phone keyboard may hide it). */
  const [added, setAdded] = useState("");
  const amountRef = useRef<HTMLInputElement>(null);
  const form = useRef<HTMLFormElement>(null);
  /** The sub-category and the person stay for the next entry: once recorded, they are no longer something to lose. */
  const kept = useRef({ sub: "", who: "" });
  // Something is typed: nothing may reload the page by itself. Written straight on the element (see dirty.ts).
  useLayoutEffect(() => {
    const typed = (v: string, saved = "") => !!v.trim() && v !== saved;
    form.current?.toggleAttribute("data-dirty", typed(amount) || typed(label) || typed(sub, kept.current.sub) || typed(who, kept.current.who));
  }, [amount, label, sub, who]);
  const used = subcategoryChoices(claims, [group]).filter((c) => c.key).sort((a, b) => b.count - a.count).slice(0, 6).map((c) => c.label);
  const ready = strings.form.suggestions[group];
  const seen = new Set<string>();
  const chips = [...used, ...ready].filter((s) => { const k = normKey(s); if (seen.has(k)) return false; seen.add(k); return true; });
  const submit = (e: Event) => {
    e.preventDefault();
    const cents = parseTypedAmount(amount);
    if (cents == null || cents <= 0) {
      setError(ambiguity(amount) || V.quickInvalid);
      amountRef.current?.focus();
      return;
    }
    try {
      onAdd({ group, amount: cents, subcategory: sub.trim(), label: label.trim() || sub.trim() || strings.groups[group], beneficiary: who.trim(), date: "" });
    } catch (e) {
      setError(whyRefused(e, V.quickInvalid));
      return;
    }
    kept.current = { sub, who };
    setAmount(""); setLabel(""); setError(""); setAdded(formatMoney(cents));
    amountRef.current?.focus();
  };
  return (
    <section class="panel quick no-print" aria-labelledby="quick-title">
      <h3 class="section-title" id="quick-title">{V.quickTitle}</h3>
      <form ref={form} onSubmit={submit} noValidate>
        <label class="f">
          {V.quickAmount}
          <input ref={amountRef} type="text" inputMode="decimal" required autoComplete="off" value={amount} aria-invalid={error && error !== strings.clock.refused ? true : undefined} aria-describedby={error ? "quick-error" : undefined}
            onInput={(e) => { setAmount((e.target as HTMLInputElement).value); setError(""); setAdded(""); }} />
        </label>
        <AmountRead value={amount} />
        {chips.length > 0 && <div role="group" aria-label={V.quickSubs} class="chips">
          {chips.map((c) => (
            <button key={c} type="button" class="chip" aria-pressed={sub.toLowerCase() === c.toLowerCase()} onClick={() => setSub(sub.toLowerCase() === c.toLowerCase() ? "" : c)}>{c}</button>
          ))}
        </div>}
        <label class="f">{V.quickSub}<input type="text" maxLength={60} autoComplete="off" value={sub} onInput={(e) => setSub((e.target as HTMLInputElement).value)} /></label>
        <div class="grid2">
          <label class="f">{V.quickLabel}<input type="text" maxLength={120} autoComplete="off" value={label} onInput={(e) => setLabel((e.target as HTMLInputElement).value)} /></label>
          <label class="f">{V.quickFor}<input type="text" maxLength={60} autoComplete="off" value={who} onInput={(e) => setWho((e.target as HTMLInputElement).value)} /></label>
        </div>
        {added && !error && <p class="hint" role="status">{V.quickDone(added, formatMoney(paid))}</p>}
        {error && <p key={tries} id="quick-error" class="form-error" role="alert">{error}</p>}
        <div class="row"><button type="submit" class="btn primary">{V.quickAdd}</button></div>
      </form>
    </section>
  );
}

interface Props {
  claims: Claim[];
  budgets: Budget[];
  today: Ymd;
  scope: LiveScope;
  onScope: (s: LiveScope) => void;
  onAdd: (q: QuickInput) => void;
  onSeeBudgets: () => void;
}

export function LiveView({ claims, budgets, today, scope, onScope, onAdd, onSeeBudgets }: Props) {
  const V = strings.live;
  const s = liveSummary(claims, budgets, scope, today);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus(), []);
  const ratio = s.budget ? Math.min(100, Math.round(s.budget.ratio * 100)) : 0;
  const pct = s.budget ? (s.budget.spent > s.budget.limit ? Math.ceil((s.budget.spent * 100) / s.budget.limit) : Math.floor((s.budget.spent * 100) / s.budget.limit)) : 0;
  return (
    <main class="main live">
      <div class="row spread">
        <h2 id="live-title" ref={title} tabIndex={-1}>{V.title}</h2>
        <label class="f inline">
          {V.family}
          <select value={scope} onChange={(e) => onScope((e.target as HTMLSelectElement).value as LiveScope)}>
            {GROUPS.map((g) => <option key={g} value={g}>{strings.groups[g]}</option>)}
            <option value="all">{V.allFamilies}</option>
          </select>
        </label>
      </div>
      <p class="hint">{V.month(monthName(s.month))}</p>
      {scope !== "all" && scope !== "health" ? (
        <QuickEntry key={scope} group={scope} claims={claims} paid={s.paid} onAdd={onAdd} />
      ) : (
        <p class="hint">{scope === "health" ? V.quickHealth : V.quickAll}</p>
      )}
      <section class="tiles" aria-label={V.month(monthName(s.month))}>
        <div class="tile main"><span class="k">{V.paid}</span><span class="v">{formatMoney(s.paid)}</span><span class="n">{V.expenses(s.count)}</span></div>
        <div class="tile"><span class="k">{V.outOfPocket}</span><span class="v">{formatMoney(s.outOfPocket)}</span>{s.upcoming > 0 && <span class="n">{strings.upcomingNotCounted(s.upcoming)}</span>}</div>
        <div class="tile"><span class="k">{V.lastSame}</span><span class="v">{formatMoney(s.previousToDate)}</span><span class="n">{s.changePercent == null ? V.noCompare : V.change(s.changePercent)}</span></div>
        <div class="tile"><span class="k">{V.lastTotal}</span><span class="v">{formatMoney(s.previousTotal)}</span></div>
      </section>
      <section class="panel" aria-labelledby="live-budget">
        <h3 class="section-title" id="live-budget">{V.budget}</h3>
        {s.budget ? (
          <>
            <div class={`budget lvl-${s.budget.level} inline`}>
              <span class="bar" aria-hidden="true"><i style={{ width: `${ratio}%` }} /></span>
              <p class="budget-fig"><strong>{V.budgetLine(s.budget.spent, s.budget.limit, pct)}</strong> <span class={`pill b-${s.budget.level}`}>{strings.budgets.level[s.budget.level]}</span></p>
            </div>
            {s.upcoming > 0 && <p class="hint">{V.afterToday(formatMoney(s.upcoming))}</p>}
            <div class="row"><button type="button" class="btn small" onClick={onSeeBudgets}>{V.seeBudgets}</button></div>
          </>
        ) : (
          <p class="hint">{scope === "all" ? V.noBudgetAll : V.noBudget} <button type="button" class="linklike" onClick={onSeeBudgets}>{V.addBudget}</button></p>
        )}
      </section>
      <LiveChart s={s} />
      <div class="live-grid">
        <section class="panel" aria-labelledby="live-by">
          <h3 class="section-title" id="live-by">{scope === "health" ? V.byCare : V.byLabel}</h3>
          {s.breakdown.length ? (
            <ul class="plain-list">
              {s.breakdown.map((l) => (
                <li key={l.key} class="row spread">
                  <span>{l.isCategory ? strings.categories[l.label as keyof typeof strings.categories] : l.label || strings.noSubcategory} <span class="live-sub">· {V.expenses(l.count)}</span></span>
                  <strong>{formatMoney(l.amount)}</strong>
                </li>
              ))}
            </ul>
          ) : <p class="empty-note">{V.emptyMonth}</p>}
        </section>
        <section class="panel" aria-labelledby="live-recent">
          <h3 class="section-title" id="live-recent">{V.recent}</h3>
          {s.recent.length ? (
            <ul class="plain-list">
              {s.recent.map((c) => (
                <li key={c.id} class="row spread">
                  <span>{c.label}<span class="live-sub stacked">{formatDate(c.date)}{kindLabel(c) ? ` · ${kindLabel(c)}` : ""}</span></span>
                  <strong>{formatMoney(c.amount)}</strong>
                </li>
              ))}
            </ul>
          ) : <p class="empty-note">{V.emptyMonth}</p>}
        </section>
      </div>
    </main>
  );
}
