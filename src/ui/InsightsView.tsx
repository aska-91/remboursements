import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Claim, Group, Ymd } from "../domain/types";
import { GROUPS, groupOf } from "../domain/types";
import { INSIGHT_MONTHS, insights, weekdayIndex, type InsightScope, type Insights, type TopLine } from "../domain/insights";
import { formatDate } from "../domain/dates";
import { formatMoney } from "../domain/money";
import { getLang, strings } from "./strings";
import { compactMoney, niceMax } from "./chartScale";

const monthLabel = (month: string, style: "short" | "long" = "long") =>
  new Intl.DateTimeFormat(getLang(), { month: style, year: style === "long" ? "numeric" : undefined, timeZone: "UTC" }).format(new Date(`${month}-15T12:00:00Z`));
/** Monday-first weekday names in the active language. */
const weekdayNames = (style: "short" | "long") =>
  Array.from({ length: 7 }, (_, i) => new Intl.DateTimeFormat(getLang(), { weekday: style, timeZone: "UTC" }).format(new Date(Date.UTC(2026, 5, 15 + i, 12))));
const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);
const groupVar = (g: Group) => `var(--fam-${g})`;

/** Ring chart of the share of each family; the legend rows are the buttons (keyboard and touch), the ring only follows. */
function Donut({ data }: { data: Insights }) {
  const D = strings.insights.donut;
  const [picked, setPicked] = useState<Group | null>(null);
  const total = data.byGroup.reduce((s, g) => s + g.paid, 0);
  const R = 70, W = 26, C = 2 * Math.PI * R;
  let offset = 0;
  const current = picked ? data.byGroup.find((g) => g.group === picked) : undefined;
  return (
    <section class="panel ins-panel" aria-labelledby="ins-donut">
      <h3 id="ins-donut">{D.title}</h3>
      <div class="donut-wrap">
        <svg class="donut" viewBox="0 0 200 200" role="img" aria-label={data.byGroup.map((g) => D.share(strings.groups[g.group], pct(g.paid, total), formatMoney(g.paid))).join(". ")}>
          <circle cx="100" cy="100" r={R} fill="none" stroke="var(--line)" stroke-width={W} />
          {data.byGroup.map((g) => {
            const len = total > 0 ? (g.paid / total) * C : 0; // only expenses of 0 €: an empty ring
            const el = (
              <circle key={g.group} class={`donut-seg${picked && picked !== g.group ? " dim" : ""}`} cx="100" cy="100" r={R} fill="none" stroke={groupVar(g.group)} stroke-width={picked === g.group ? W + 6 : W}
                stroke-dasharray={`${Math.max(0, len - 1.5)} ${C - Math.max(0, len - 1.5)}`} stroke-dashoffset={-offset} transform="rotate(-90 100 100)" />
            );
            offset += len;
            return el;
          })}
          <text x="100" y="94" text-anchor="middle" class="donut-v">{formatMoney(current ? current.paid : total)}</text>
          <text x="100" y="116" text-anchor="middle" class="donut-k">{current ? `${pctText(pct(current.paid, total))}` : D.all}</text>
        </svg>
        <ul class="legend-list">
          {data.byGroup.map((g) => (
            <li key={g.group}>
              <button type="button" class="legend-row" aria-pressed={picked === g.group} onClick={() => setPicked(picked === g.group ? null : g.group)}>
                <span class="swatch" style={{ background: groupVar(g.group) }} aria-hidden="true" />
                <span class="legend-name">{strings.groups[g.group]}</span>
                <span class="legend-val">{formatMoney(g.paid)} · {pctText(pct(g.paid, total))}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
      <p class="hint">{D.centerHint}</p>
    </section>
  );
}

/** Stacked bars per month with the 3-month mean; families can be hidden, a month shows its detail. */
function Monthly({ data }: { data: Insights }) {
  const M = strings.insights.monthly;
  const present = GROUPS.filter((g) => data.monthly.some((m) => m.byGroup[g] > 0));
  const [hidden, setHidden] = useState<Group[]>([]);
  const [sel, setSel] = useState<string | null>(null);
  const visible = present.filter((g) => !hidden.includes(g));
  const totalOf = (m: Insights["monthly"][number]) => visible.reduce((s, g) => s + m.byGroup[g], 0);
  const max = niceMax(Math.max(...data.monthly.map(totalOf), ...data.monthly.map((m) => m.average), 0), 1000);
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const measure = () => setWidth(Math.max(280, el.clientWidth));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const o = new ResizeObserver(measure);
    o.observe(el);
    return () => o.disconnect();
  }, []);
  const L = 44, R = 8, T = 10, B = 28, H = 190;
  const n = data.monthly.length;
  const step = (width - L - R) / n;
  const bar = Math.max(6, Math.min(44, step * 0.66));
  const y = (v: number) => T + (H - T - B) * (1 - v / max);
  const selected = data.monthly.find((m) => m.month === sel) ?? data.monthly[n - 1]!;
  const every = step < 26 ? Math.ceil(26 / step) : 1;
  const line = data.monthly.map((m, i) => `${i ? "L" : "M"}${(L + step * i + step / 2).toFixed(1)} ${y(m.average).toFixed(1)}`).join(" ");
  return (
    <section class="panel ins-panel" aria-labelledby="ins-monthly">
      <h3 id="ins-monthly">{M.title}</h3>
      <p class="hint">{M.hint}</p>
      <div ref={wrap} class="ins-chart">
        <svg width={width} height={H} role="group" aria-label={M.label(monthLabel(data.monthly[0]!.month), monthLabel(data.monthly[n - 1]!.month))}>
          {[0, 0.5, 1].map((f) => (
            <g key={f}>
              <line class="grid" x1={L} x2={width - R} y1={y(max * f)} y2={y(max * f)} />
              <text class="axis" x={L - 6} y={y(max * f) + 4} text-anchor="end">{compactMoney(max * f)}</text>
            </g>
          ))}
          {data.monthly.map((m, i) => {
            const x = L + step * i + (step - bar) / 2;
            let acc = 0;
            return (
              <g key={m.month} class={`ins-bar${selected.month === m.month ? " on" : ""}`} tabindex={0} role="img" aria-label={`${monthLabel(m.month)}: ${formatMoney(totalOf(m))}`}
                onMouseEnter={() => setSel(m.month)} onFocus={() => setSel(m.month)} onClick={() => setSel(m.month)}>
                <rect class="hit" x={L + step * i} y={T} width={step} height={H - T - B} fill="transparent" stroke="none" />
                {visible.map((g) => {
                  const h = (m.byGroup[g] / max) * (H - T - B);
                  if (h <= 0) return null;
                  acc += h;
                  return <rect key={g} x={x} y={T + (H - T - B) - acc} width={bar} height={h} fill={groupVar(g)} rx="2" />;
                })}
                {i % every === 0 && <text class="axis" aria-hidden="true" x={L + step * i + step / 2} y={H - 10} text-anchor="middle">{monthLabel(m.month, "short")}</text>}
              </g>
            );
          })}
          <path d={line} class="ins-mean" fill="none" />
        </svg>
      </div>
      <p class="ins-readout" aria-live="polite">
        <strong>{M.readout(monthLabel(selected.month), totalOf(selected) ? formatMoney(totalOf(selected)) : M.none)}</strong>
        {visible.filter((g) => selected.byGroup[g] > 0).map((g) => (
          <span key={g} class="ro-item"><span class="swatch" style={{ background: groupVar(g) }} aria-hidden="true" />{strings.groups[g]} {formatMoney(selected.byGroup[g])}</span>
        ))}
      </p>
      <div class="legend-inline" role="group" aria-label={strings.insights.family}>
        {present.map((g) => (
          <button key={g} type="button" class="legend-chip" aria-pressed={!hidden.includes(g)} onClick={() => setHidden(hidden.includes(g) ? hidden.filter((x) => x !== g) : [...hidden, g])}>
            <span class="swatch" style={{ background: groupVar(g) }} aria-hidden="true" />{strings.groups[g]}
          </button>
        ))}
        <span class="legend-chip static"><svg width="18" height="8" aria-hidden="true"><line x1="0" x2="18" y1="4" y2="4" class="ins-mean" /></svg>{M.mean}</span>
      </div>
      <div class="sr-only"><table>
        <caption>{M.table}</caption>
        <thead><tr><th scope="col">{M.month}</th>{present.map((g) => <th key={g} scope="col">{strings.groups[g]}</th>)}<th scope="col">{M.total}</th></tr></thead>
        <tbody>{data.monthly.map((m) => <tr key={m.month}><th scope="row">{monthLabel(m.month)}</th>{present.map((g) => <td key={g}>{formatMoney(m.byGroup[g])}</td>)}<td>{formatMoney(m.total)}</td></tr>)}</tbody>
      </table></div>
    </section>
  );
}

/** A percentage written the way the language does: "42 %" in French, "42%" in English. */
const pctText = (n: number) => (getLang() === "fr" ? `${n}\u00a0%` : `${n}%`);

/** One square per day over 26 weeks; mouse, touch and arrow keys show the day's amount. */
function Heat({ data, claims }: { data: Insights; claims: Claim[] }) {
  const H = strings.insights.heat;
  const weeks = data.heat.weeks;
  const all = weeks.flat();
  const [cursor, setCursor] = useState<Ymd>(all[all.length - 1]!.date);
  const day = all.find((d) => d.date === cursor) ?? all[all.length - 1]!;
  const count = useMemo(() => claims.filter((c) => !c.cancelled && c.date === day.date && (data.scope === "all" || groupOf(c.category) === data.scope)).length, [claims, day.date, data.scope]);
  const move = (e: KeyboardEvent) => {
    const step = e.key === "ArrowLeft" ? -7 : e.key === "ArrowRight" ? 7 : e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
    if (!step) return;
    e.preventDefault();
    const idx = all.findIndex((d) => d.date === cursor) + step;
    if (idx >= 0 && idx < all.length) setCursor(all[idx]!.date);
  };
  const names = weekdayNames("short");
  const wrap = useRef<HTMLDivElement>(null);
  const [avail, setAvail] = useState(0);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const measure = () => setAvail(el.clientWidth);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const o = new ResizeObserver(measure);
    o.observe(el);
    return () => o.disconnect();
  }, []);
  const GAP = 3, LEFT = 30, TOP = 16;
  // Squares use the room there is (never smaller than 12, so that a phone scrolls); the latest weeks are in view.
  const CELL = Math.max(12, Math.min(26, avail ? Math.floor((avail - LEFT) / weeks.length) - GAP : 14));
  useEffect(() => { const el = wrap.current; if (el) el.scrollLeft = el.scrollWidth; }, [avail]);
  // Keep the chosen day in view when the calendar is wider than the screen (arrow keys on a phone).
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const w = weeks.findIndex((wk) => wk.some((d) => d.date === cursor));
    if (w < 0) return;
    const x = LEFT + w * (CELL + GAP);
    if (x < el.scrollLeft + LEFT) el.scrollLeft = Math.max(0, x - LEFT);
    else if (x + CELL > el.scrollLeft + el.clientWidth) el.scrollLeft = x + CELL - el.clientWidth + GAP;
  }, [cursor, CELL]);
  const months: { x: number; label: string }[] = [];
  weeks.forEach((w, i) => {
    const first = w[0]!;
    if (i === 0 || first.date.slice(5, 7) !== weeks[i - 1]![0]!.date.slice(5, 7)) months.push({ x: LEFT + i * (CELL + GAP), label: monthLabel(first.date.slice(0, 7), "short") });
  });
  return (
    <section class="panel ins-panel" aria-labelledby="ins-heat">
      <h3 id="ins-heat">{H.title}</h3>
      <p class="hint">{H.hint}</p>
      <div ref={wrap} class="ins-chart heat-scroll">
        <svg width={LEFT + weeks.length * (CELL + GAP)} height={TOP + 7 * (CELL + GAP)} tabindex={0} role="application" aria-roledescription="calendar" aria-label={H.label} onKeyDown={move as unknown as (e: Event) => void}>
          {[0, 2, 4, 6].map((d) => <text key={d} class="axis" x={0} y={TOP + d * (CELL + GAP) + CELL - 2}>{names[d]}</text>)}
          {months.map((m) => <text key={m.x} class="axis" x={m.x} y={10}>{m.label}</text>)}
          {weeks.map((w, i) => w.map((d) => (
            <rect key={d.date} class={`heat-cell l${d.level}${d.date === cursor ? " cur" : ""}`} x={LEFT + i * (CELL + GAP)} y={TOP + weekdayIndex(d.date) * (CELL + GAP)} width={CELL} height={CELL} rx="3"
              onMouseEnter={() => setCursor(d.date)} onClick={() => setCursor(d.date)} />
          )))}
        </svg>
      </div>
      <ul class="sr-only">{all.filter((d) => d.paid > 0).map((d) => <li key={d.date}>{formatDate(d.date)}: {formatMoney(d.paid)}</li>)}</ul>
      <p class="ins-readout" aria-live="polite">{day.paid > 0 ? H.readout(formatDate(day.date), formatMoney(day.paid), Math.max(1, count)) : H.none(formatDate(day.date))}</p>
      <div class="legend-inline" aria-hidden="true">
        <span class="legend-chip static">{H.less}</span>
        {[0, 1, 2, 3, 4].map((l) => <svg key={l} width="14" height="14"><rect width="14" height="14" rx="3" class={`heat-cell l${l}`} /></svg>)}
        <span class="legend-chip static">{H.more}</span>
      </div>
    </section>
  );
}

function Weekday({ data }: { data: Insights }) {
  const W = strings.insights.weekday;
  const names = weekdayNames("long");
  const short = weekdayNames("short");
  const max = Math.max(1, ...data.weekday.map((d) => d.paid));
  const [sel, setSel] = useState(() => data.weekday.reduce((best, d, i, a) => (d.paid > a[best]!.paid ? i : best), 0));
  return (
    <section class="panel ins-panel" aria-labelledby="ins-week">
      <h3 id="ins-week">{W.title}</h3>
      <ul class="week-bars">
        {data.weekday.map((d, i) => (
          <li key={i}>
            <button type="button" class={`week-col${sel === i ? " on" : ""}`} aria-pressed={sel === i} aria-label={W.readout(names[i]!, formatMoney(d.paid), d.count)} onClick={() => setSel(i)} onMouseEnter={() => setSel(i)}>
              <span class="week-fill" style={{ height: `${Math.round((d.paid / max) * 100)}%` }} />
            </button>
            <span class="axis-t">{short[i]}</span>
          </li>
        ))}
      </ul>
      <p class="ins-readout" aria-live="polite">{W.readout(names[sel]!, formatMoney(data.weekday[sel]!.paid), data.weekday[sel]!.count)}</p>
    </section>
  );
}

function Refunds({ data }: { data: Insights }) {
  const R = strings.insights.refunds;
  if (!data.sources.length) return null;
  return (
    <section class="panel ins-panel" aria-labelledby="ins-refunds">
      <h3 id="ins-refunds">{R.title}</h3>
      <p class="hint">{R.hint}</p>
      <ul class="plain-list refund-list">
        {data.sources.map((s) => (
          <li key={s.source} class="refund-row">
            <div class="refund-head"><strong>{strings.sources[s.source]}</strong><span>{s.expected > 0 ? R.of(formatMoney(s.received), formatMoney(s.expected), Math.round((s.rate ?? 0) * 100)) : R.nothingExpected}</span></div>
            <div class="meter" role="img" aria-label={`${R.received}: ${Math.round((s.rate ?? 0) * 100)}%`}><span style={{ width: `${Math.min(100, Math.round((s.rate ?? 0) * 100))}%` }} /></div>
            <div class="refund-sub">
              <span>{s.medianDays != null ? R.median(s.medianDays) : R.noPaid}</span>
              {s.late > 0 && <span class="tag-late">{R.late(s.late)}</span>}
              {s.refused > 0 && <span>{R.refused(formatMoney(s.refused))}</span>}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

const TOPS = ["store", "practitioner", "subcategory", "beneficiary", "project"] as const;
function Rankings({ data }: { data: Insights }) {
  const T = strings.insights.top;
  const available = TOPS.filter((k) => data.top[k].length > 0);
  const [kind, setKind] = useState<(typeof TOPS)[number]>(available[0] ?? "store");
  const shown = available.includes(kind) ? kind : available[0];
  const lines: TopLine[] = shown ? data.top[shown] : [];
  const max = Math.max(1, ...lines.map((l) => l.paid));
  return (
    <section class="panel ins-panel" aria-labelledby="ins-top">
      <h3 id="ins-top">{T.title}</h3>
      {available.length === 0 ? <p class="hint">{T.empty}</p> : (
        <>
          <div class="seg" role="group" aria-label={T.title}>
            {available.map((k) => <button key={k} type="button" class="chip" aria-pressed={shown === k} onClick={() => setKind(k)}>{T[k]}</button>)}
          </div>
          <ol class="rank-list">
            {lines.map((l) => (
              <li key={l.key} title={T.line(l.label, formatMoney(l.paid), l.count)}>
                <span class="rank-name">{l.label}</span>
                <span class="rank-bar" aria-hidden="true"><span style={{ width: `${Math.max(3, Math.round((l.paid / max) * 100))}%` }} /></span>
                <span class="rank-val">{formatMoney(l.paid)}</span>
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  );
}

/** Plain-language findings drawn from the numbers. */
function highlights(d: Insights): string[] {
  const H = strings.insights.h;
  const out: string[] = [];
  const top = d.byGroup[0];
  const total = d.byGroup.reduce((s, g) => s + g.paid, 0);
  if (top && d.byGroup.length > 1) out.push(H.topGroup(strings.groups[top.group], pct(top.paid, total)));
  if (d.pace && d.pace.paid > 0) {
    const p = d.pace.change;
    const projected = formatMoney(d.pace.projected);
    if (p != null) out.push(Math.abs(p) < 5 ? H.paceSame(projected) : p > 0 ? H.paceUp(p, projected) : H.paceDown(-p, projected));
  }
  const expected = d.sources.reduce((s, x) => s + x.expected, 0);
  if (expected > 0) out.push(H.refundRate(pct(d.received, expected)));
  const timed = d.sources.filter((s) => s.medianDays != null && s.paidLines >= 2).sort((a, b) => a.medianDays! - b.medianDays!);
  if (timed.length >= 2 && timed[0]!.medianDays !== timed[timed.length - 1]!.medianDays) {
    out.push(H.slowest(strings.sources[timed[timed.length - 1]!.source], timed[timed.length - 1]!.medianDays!));
    out.push(H.fastest(strings.sources[timed[0]!.source], timed[0]!.medianDays!));
  }
  const busiest = d.weekday.reduce((best, w, i, a) => (w.paid > a[best]!.paid ? i : best), 0);
  if (d.weekday[busiest]!.paid > 0 && d.count >= 7) out.push(H.busiestDay(weekdayNames("long")[busiest]!.replace(/^./, (c) => c.toUpperCase())));
  const topMonth = [...d.monthly].sort((a, b) => b.total - a.total)[0];
  if (topMonth && topMonth.total > 0 && d.monthly.filter((m) => m.total > 0).length >= 3) out.push(H.topMonth(monthLabel(topMonth.month), formatMoney(topMonth.total)));
  const big = d.biggest[0];
  if (big) out.push(H.biggest(big.label, formatMoney(big.amount)));
  return out;
}

interface Props { claims: Claim[]; today: Ymd; scope: InsightScope; onScope: (s: InsightScope) => void; months: number; onMonths: (m: number) => void }

export function InsightsView({ claims, today, scope, onScope, months, onMonths }: Props) {
  const I = strings.insights;
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => { title.current?.focus(); }, []);
  const data = useMemo(() => insights(claims, scope, months, today), [claims, scope, months, today]);
  const found = highlights(data); // not memoised: the sentences follow the language, read at render
  return (
    <main class="main live insights" aria-labelledby="ins-title">
      <div class="row spread">
        <h2 id="ins-title" tabIndex={-1} ref={title}>{I.title}</h2>
        <label class="f inline">{I.family}
          <select value={scope} onChange={(e) => onScope((e.target as HTMLSelectElement).value as InsightScope)}>
            <option value="all">{I.allFamilies}</option>
            {GROUPS.map((g) => <option key={g} value={g}>{strings.groups[g]}</option>)}
          </select>
        </label>
        <label class="f inline">{I.period}
          <select value={months} onChange={(e) => onMonths(Number((e.target as HTMLSelectElement).value))}>
            {INSIGHT_MONTHS.map((m) => <option key={m} value={m}>{I.months(m)}</option>)}
          </select>
        </label>
      </div>
      <p class="hint">{I.intro}</p>
      {data.count === 0 ? <p class="empty-note">{I.empty}</p> : (
        <>
          <div class="tiles">
            <div class="tile main"><span class="k">{I.tiles.paid}</span><span class="v">{formatMoney(data.paid)}</span><span class="n">{I.tiles.count(data.count)}</span></div>
            <div class="tile"><span class="k">{I.tiles.outOfPocket}</span><span class="v">{formatMoney(data.outOfPocket)}</span><span class="n">{I.tiles.outHint}{data.upcoming > 0 ? `. ${strings.upcomingNotCounted(data.upcoming)}` : ""}</span></div>
            <div class="tile"><span class="k">{I.tiles.refunded}</span><span class="v">{formatMoney(data.received)}</span></div>
            <div class="tile"><span class="k">{I.tiles.perMonth}</span><span class="v">{formatMoney(data.averagePerMonth)}</span><span class="n">{I.tiles.perExpense(formatMoney(data.averageExpense))}</span></div>
          </div>
          <section class="panel ins-panel" aria-labelledby="ins-found">
            <h3 id="ins-found">{I.highlights}</h3>
            {found.length ? <ul class="found">{found.map((t, i) => <li key={i}>{t}</li>)}</ul> : <p class="hint">{I.h.none}</p>}
          </section>
          <div class="ins-grid">
            <Donut key={`${scope}-${months}`} data={data} />
            <Weekday key={`w-${scope}-${months}`} data={data} />
          </div>
          <Monthly key={`m-${scope}-${months}`} data={data} />
          <Heat key={`h-${scope}`} data={data} claims={claims} />
          <div class="ins-grid">
            <Refunds data={data} />
            <Rankings key={`r-${scope}-${months}`} data={data} />
          </div>
        </>
      )}
    </main>
  );
}
