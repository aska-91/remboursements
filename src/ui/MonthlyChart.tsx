import { useEffect, useRef, useState } from "preact/hooks";
import type { MonthlySeries } from "../domain/report";
import { formatMoney } from "../domain/money";
import { getLang, strings } from "./strings";

/** Narrowest and widest bar step (SVG units); the plot height is fixed. */
const MIN_STEP = 30;
const MAX_STEP = 76;
const PLOT_H = 150;
const LEFT = 56;
const RIGHT = 10;
const TOP = 14;
const BOTTOM = 44;

/** Rounds up to 1, 2 or 5 times a power of ten, so the scale has round numbers. */
function niceMax(cents: number): number {
  if (cents <= 0) return 100;
  const p = 10 ** Math.floor(Math.log10(cents));
  const n = cents / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}

const compact = (cents: number) =>
  new Intl.NumberFormat(getLang() === "fr" ? "fr-FR" : "en-IE", { style: "currency", currency: "EUR", notation: "compact", maximumFractionDigits: 1 })
    .format(cents / 100)
    .replace(/[  ]/g, " ");

function monthName(month: string, style: "short" | "long"): string {
  return new Intl.DateTimeFormat(getLang(), { month: style, ...(style === "long" ? { year: "numeric" as const } : {}), timeZone: "UTC" }).format(
    new Date(`${month}-15T12:00:00Z`),
  );
}

/**
 * What was paid each month, split into out-of-pocket, still to receive and refunded.
 * Hand-drawn SVG (no library); the figures are repeated in a table for screen readers.
 */
export function MonthlyChart({ series }: { series: MonthlySeries }) {
  const C = strings.history.chart;
  const months = series.months;
  const positive = (n: number) => Math.max(0, n);
  const max = niceMax(Math.max(...months.map((m) => positive(m.advanced)), 0));
  // The bars use the room there is: wide on a computer, narrow (and scrollable) with many months.
  const wrap = useRef<HTMLDivElement>(null);
  const [available, setAvailable] = useState(0);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const measure = () => setAvailable(el.clientWidth);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  // On a narrow screen the chart scrolls: open it on the latest months, the ones that matter most.
  useEffect(() => {
    const el = wrap.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [available, months.length]);
  const step = Math.min(MAX_STEP, Math.max(MIN_STEP, available ? (available - LEFT - RIGHT) / months.length : 34));
  const BAR = Math.round(step * 0.62);
  const width = Math.round(LEFT + RIGHT + months.length * step);
  const height = TOP + PLOT_H + BOTTOM;
  const y = (cents: number) => TOP + PLOT_H - (cents / max) * PLOT_H;
  const ticks = [0, max / 2, max];
  const first = monthName(months[0]!.month, "long");
  const last = monthName(months[months.length - 1]!.month, "long");

  return (
    <section class="panel chart-panel" aria-labelledby="chart-title">
      <h3 class="section-title" id="chart-title">{C.title}</h3>
      <ul class="legend" aria-hidden="true">
        <li><span class="swatch cost" />{C.cost}</li>
        <li><span class="swatch pending" />{C.pending}</li>
        <li><span class="swatch refunded" />{C.refunded}</li>
      </ul>
      <div class="chart-scroll" tabIndex={0} role="region" aria-label={C.scroll} ref={wrap}>
        <svg class="chart" viewBox={`0 0 ${width} ${height}`} width={width} height={height} role="img" aria-label={C.label(first, last)}>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={LEFT - 4} x2={width - RIGHT} y1={y(t)} y2={y(t)} class="grid" />
              <text x={LEFT - 8} y={y(t) + 4} text-anchor="end" class="axis">{compact(t)}</text>
            </g>
          ))}
          {months.map((m, k) => {
            const cost = positive(m.outOfPocket);
            const pending = positive(m.remaining);
            const refunded = positive(m.received);
            const x = LEFT + k * step + (step - BAR) / 2;
            // Stacked from the bottom: out-of-pocket, still to receive, refunded.
            const parts: [string, number, number][] = [["cost", 0, cost], ["pending", cost, pending], ["refunded", cost + pending, refunded]];
            const showYear = k === 0 || m.month.endsWith("-01");
            return (
              <g key={m.month}>
                <title>{`${monthName(m.month, "long")}: ${C.paid} ${formatMoney(m.advanced)} · ${C.cost} ${formatMoney(m.outOfPocket)} · ${C.pending} ${formatMoney(m.remaining)} · ${C.refunded} ${formatMoney(m.received)}`}</title>
                {parts.map(([kind, from, size]) =>
                  size > 0 ? (
                    <rect key={kind} class={`bar-${kind}`} x={x} width={BAR} y={y(from + size)} height={Math.max(1, y(from) - y(from + size))} rx={2} />
                  ) : null,
                )}
                <text x={x + BAR / 2} y={TOP + PLOT_H + 16} text-anchor="middle" class="axis">{monthName(m.month, "short")}</text>
                {showYear && <text x={x + BAR / 2} y={TOP + PLOT_H + 30} text-anchor="middle" class="axis year">{m.month.slice(0, 4)}</text>}
              </g>
            );
          })}
        </svg>
      </div>
      {series.truncated && <p class="hint">{C.truncated(months.length)}</p>}
      <table class="sr-only">
        <caption>{C.title}</caption>
        <thead>
          <tr>
            <th scope="col">{C.month}</th><th scope="col">{C.paid}</th><th scope="col">{C.cost}</th><th scope="col">{C.pending}</th><th scope="col">{C.refunded}</th>
          </tr>
        </thead>
        <tbody>
          {months.map((m) => (
            <tr key={m.month}>
              <th scope="row">{monthName(m.month, "long")}</th>
              <td>{formatMoney(m.advanced)}</td><td>{formatMoney(m.outOfPocket)}</td><td>{formatMoney(m.remaining)}</td><td>{formatMoney(m.received)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
