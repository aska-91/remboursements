import { useMemo } from "preact/hooks";
import { useSessionState } from "./useSessionState";
import type { Category, Claim, Group, Ymd } from "../domain/types";
import { GROUPS, HEALTH_CATEGORIES } from "../domain/types";
import {
  ALL_FILTER, PERIOD_PRESETS, buildReport, monthlySeries, normKey, periodRange, beneficiaryChoices, practitionerChoices, statusOf, storeChoices, subcategoryChoices,
  type Breakdown as BreakdownDef, type BreakdownRow, type PeriodPreset, type Report, type ReportFilter, type Totals,
} from "../domain/report";
import { claimReceived, claimRemaining, outOfPocket } from "../domain/status";
import { formatDate, MAX_DATE, MIN_DATE, today as todayNow } from "../domain/dates";
import { formatMoney } from "../domain/money";
import { buildReportCsv } from "../export/reportCsv";
import { download } from "./download";
import { MonthlyChart } from "./MonthlyChart";
import { kindLabel } from "./labels";
import { memo } from "./memo";
import { getLang, strings } from "./strings";

type Preset = PeriodPreset | "custom";

function monthLabel(month: string): string {
  return new Intl.DateTimeFormat(getLang(), { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-15T12:00:00Z`));
}

const slug = (s: string) => normKey(s).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "all";

function rowName(dimension: Report["dimension"], r: BreakdownRow, spellings: { store: Map<string, string>; practitioner: Map<string, string>; beneficiary: Map<string, string> }): string {
  switch (dimension) {
    case "group": return strings.groups[r.key as Group];
    case "category": return strings.categories[r.key as Category];
    case "store": return spellings.store.get(r.key) || r.label || strings.noStore;
    case "practitioner": return spellings.practitioner.get(r.key) || r.label || strings.noPractitioner;
    case "subcategory": return r.label || strings.noSubcategory;
    case "beneficiary": return spellings.beneficiary.get(r.key) || r.label || strings.noBeneficiary;
  }
}

function Tile({ k, v, n, tone = "" }: { k: string; v: string; n: string; tone?: string }) {
  return (
    <div class={`tile ${tone}`}>
      <span class="k">{k}</span>
      <span class="v">{v}</span>
      <span class="n">{n}</span>
    </div>
  );
}

interface Props {
  /** Current language, so memoised results follow a language change. */
  lang: string;
  claims: Claim[];
  today: Ymd;
  toast: (msg: string) => void;
}

export const HistoryView = memo(function HistoryView({ lang, claims, today, toast }: Props) {
  const H = strings.history;
  const [group, setGroup] = useSessionState<Group | "all">("history.group", "all");
  const [category, setCategory] = useSessionState<Category | "all">("history.category", "all");
  const [wantedStore, setStore] = useSessionState<string>("history.store", "all");
  const [wantedPractitioner, setPractitioner] = useSessionState<string>("history.practitioner", "all");
  const [wantedSub, setSubcategory] = useSessionState<string>("history.subcategory", "all");
  const [wantedBeneficiary, setBeneficiary] = useSessionState<string>("history.beneficiary", "all");
  const [preset, setPreset] = useSessionState<Preset>("history.preset", "all");
  const [custom, setCustom] = useSessionState("history.custom", { from: "", to: "" });
  const [newestFirst, setNewestFirst] = useSessionState("history.newestFirst", true);

  const stores = useMemo(() => storeChoices(claims), [claims]);
  // A store or sub-category chosen earlier may no longer exist (deleted, renamed, imported data): fall back to "all".
  const store = wantedStore === "all" || stores.some((s) => s.key === wantedStore) ? wantedStore : "all";
  const subs = useMemo(
    () => subcategoryChoices(
      group === "shopping" && store !== "all" ? claims.filter((c) => normKey(c.store) === store) : claims,
      group === "all" || group === "health" ? ["shopping"] : [group],
    ),
    [claims, group, store],
  );
  // Only the practitioners of the chosen type of care are offered (a specialist cannot be chosen under "general practitioner").
  const practitioners = useMemo(
    () => practitionerChoices(group === "health" && category !== "all" ? claims.filter((c) => c.category === category) : claims),
    [claims, group, category],
  );
  // One spelling per name in the filters and in the tables, taken from all the expenses, not from the period shown.
  const spellings = useMemo(() => ({
    store: new Map(storeChoices(claims).map((c) => [c.key, c.label])),
    practitioner: new Map(practitionerChoices(claims).map((c) => [c.key, c.label])),
    beneficiary: new Map(beneficiaryChoices(claims).map((c) => [c.key, c.label])),
  }), [claims]);
  const beneficiaries = useMemo(() => beneficiaryChoices(claims), [claims]);
  const beneficiary = wantedBeneficiary === "all" || beneficiaries.some((b) => b.key === wantedBeneficiary) ? wantedBeneficiary : "all";
  const practitioner = wantedPractitioner === "all" || practitioners.some((p) => p.key === wantedPractitioner) ? wantedPractitioner : "all";
  const subcategory = wantedSub === "all" || subs.some((s) => s.key === wantedSub) ? wantedSub : "all";

  const range = preset === "custom" ? custom : periodRange(preset, today);
  const filter: ReportFilter = { ...ALL_FILTER, group, category, store, practitioner, subcategory, beneficiary, ...range };
  const report = useMemo(
    () => buildReport(claims, filter, today, newestFirst),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [claims, group, category, store, practitioner, subcategory, beneficiary, range.from, range.to, today, newestFirst],
  );
  const withoutStore = useMemo(
    () => claims.filter((c) => c.category === "item_return" && !c.cancelled && !c.store.trim()).length,
    [claims],
  );

  const changeGroup = (g: Group | "all") => {
    setGroup(g);
    setCategory("all");
    setPractitioner("all");
    setStore("all");
    setSubcategory("all");
  };

  // What the report is about, for the printed header and the file names.
  const what =
    group === "health" ? (category === "all" ? strings.groups.health : strings.categories[category])
    : group === "shopping" ? (store === "all" ? strings.groups.shopping : stores.find((s) => s.key === store)?.label || strings.noStore)
    : group !== "all" ? strings.groups[group]
    : strings.allFamilies;
  const practitionerLabel = group === "health" && practitioner !== "all" ? practitioners.find((p) => p.key === practitioner)?.label || strings.noPractitioner : "";
  const beneficiaryLabel = beneficiary !== "all" ? beneficiaries.find((b) => b.key === beneficiary)?.label || strings.noBeneficiary : "";
  const subtitle = [what, practitionerLabel, subcategory !== "all" ? subs.find((s) => s.key === subcategory)?.label || strings.noSubcategory : "", beneficiaryLabel].filter(Boolean).join(" · ");
  const periodText = H.periodText(range.from, range.to);

  const exportCsv = () => {
    // The date of this moment: the one on the screen may be up to a minute old.
    const day = todayNow();
    const period = preset === "custom" ? custom : periodRange(preset, day);
    const now = day === today ? report : buildReport(claims, { ...filter, ...period }, day, newestFirst);
    download(H.csvFile(slug(subtitle).slice(0, 40).replace(/-$/, ""), day), buildReportCsv(now, day), "text/csv;charset=utf-8");
    toast(strings.backup.exported);
  };
  const print = () => {
    // Chrome proposes the page title as the PDF file name, and keeps it in the print queue and the browser's history:
    // no name of a practitioner, a store or a person in it (the page itself says what it is about).
    const previous = document.title;
    document.title = `${strings.appName} · ${H.title} · ${todayNow()}`;
    const restore = () => { document.title = previous; window.removeEventListener("afterprint", restore); };
    window.addEventListener("afterprint", restore);
    window.print();
  };

  const t = report.totals;
  // The chart always reads oldest to newest, whatever the order chosen for the list below.
  const series = useMemo(() => monthlySeries(report.claims, today), [report.claims, today]);
  return (
    <section class="history" aria-labelledby="history-title" data-lang={lang}>
      <div class="print-only print-head">
        <h2>{H.printTitle(subtitle, "")}</h2>
        <p>{periodText} · {H.printedOn(formatDate(today))}</p>
      </div>
      <h2 id="history-title" class="no-print">{H.title}</h2>

      <div class="panel filters-panel no-print" role="group" aria-label={H.filtersLabel}>
        <div class="filter-grid">
          <label class="f">
            {H.family}
            <select value={group} onChange={(e) => changeGroup((e.target as HTMLSelectElement).value as Group | "all")}>
              <option value="all">{strings.allFamilies}</option>
              {GROUPS.map((g) => <option key={g} value={g}>{strings.groups[g]}</option>)}
            </select>
          </label>
          {group === "health" && (
            <label class="f">
              {H.type}
              <select value={category} onChange={(e) => setCategory((e.target as HTMLSelectElement).value as Category | "all")}>
                <option value="all">{H.allTypes}</option>
                {HEALTH_CATEGORIES.map((c) => <option key={c} value={c}>{strings.categories[c]}</option>)}
              </select>
            </label>
          )}
          {group === "health" && (
            <label class="f">
              {H.practitioner}
              <select value={practitioner} onChange={(e) => setPractitioner((e.target as HTMLSelectElement).value)}>
                <option value="all">{H.allPractitioners}</option>
                {practitioners.map((p) => <option key={p.key} value={p.key}>{p.label || strings.noPractitioner}</option>)}
              </select>
            </label>
          )}
          {group === "shopping" && (
            <label class="f">
              {H.store}
              <select value={store} onChange={(e) => { setStore((e.target as HTMLSelectElement).value); setSubcategory("all"); }}>
                <option value="all">{H.allStores}</option>
                {stores.map((s) => <option key={s.key} value={s.key}>{s.label || strings.noStore}</option>)}
              </select>
            </label>
          )}
          {group !== "all" && group !== "health" && (
            <label class="f">
              {H.subcategory}
              <select value={subcategory} onChange={(e) => setSubcategory((e.target as HTMLSelectElement).value)}>
                <option value="all">{H.allSubcategories}</option>
                {subs.map((s) => <option key={s.key} value={s.key}>{s.label || strings.noSubcategory}</option>)}
              </select>
            </label>
          )}
          {beneficiaries.some((b) => b.key) && (
            <label class="f">
              {H.beneficiary}
              <select value={beneficiary} onChange={(e) => setBeneficiary((e.target as HTMLSelectElement).value)}>
                <option value="all">{H.allBeneficiaries}</option>
                {beneficiaries.map((b) => <option key={b.key} value={b.key}>{b.label || strings.noBeneficiary}</option>)}
              </select>
            </label>
          )}
          <label class="f">
            {H.period}
            <select value={preset} onChange={(e) => setPreset((e.target as HTMLSelectElement).value as Preset)}>
              {PERIOD_PRESETS.map((p) => <option key={p} value={p}>{H.presets[p]}</option>)}
              <option value="custom">{H.presets.custom}</option>
            </select>
          </label>
          {preset === "custom" && (
            <>
              <label class="f">{H.from}<input type="date" value={custom.from} min={MIN_DATE} max={custom.to || MAX_DATE} onInput={(e) => setCustom({ ...custom, from: (e.target as HTMLInputElement).value })} /></label>
              <label class="f">{H.to}<input type="date" value={custom.to} min={custom.from || MIN_DATE} max={MAX_DATE} onInput={(e) => setCustom({ ...custom, to: (e.target as HTMLInputElement).value })} /></label>
            </>
          )}
          <label class="f">
            {H.order}
            <select value={newestFirst ? "desc" : "asc"} onChange={(e) => setNewestFirst((e.target as HTMLSelectElement).value === "desc")}>
              <option value="desc">{H.newestFirst}</option>
              <option value="asc">{H.oldestFirst}</option>
            </select>
          </label>
        </div>
        <div class="row end">
          <button type="button" class="btn small" onClick={exportCsv} disabled={!report.claims.length}>{H.exportCsv}</button>
          <button type="button" class="btn small primary" onClick={print} disabled={!report.claims.length}>{H.print}</button>
        </div>
        <p class="hint">{H.cancelledNote}</p>
        {withoutStore > 0 && (group === "all" || group === "shopping") && <p class="hint warn">{H.withoutStore(withoutStore)}</p>}
      </div>

      {!report.claims.length ? (
        <div class="empty">
          <p>{H.empty}</p>
          <p class="hint">{H.emptyHint}</p>
        </div>
      ) : (
        <>
          <div class="tiles history-tiles" role="group" aria-label={H.summary}>
            <Tile k={H.advanced} v={formatMoney(t.advanced)} n={H.advancedSub(t.count)} />
            <Tile k={H.refunded} v={formatMoney(t.received)} n={H.refundedSub} />
            <Tile k={H.pending} v={formatMoney(t.remaining)} n={H.pendingSub} />
            <Tile tone="main" k={H.realCost} v={formatMoney(t.outOfPocket)} n={t.upcoming ? strings.upcomingPart(t.upcoming) : H.realCostSub} />
          </div>

          {series.months.length >= 2 && <MonthlyChart series={series} />}

          {report.breakdowns.map((b) => b.rows.length > 1 && <Breakdown key={b.dimension} breakdown={b} totals={report.totals} spellings={spellings} />)}

          <div class="timeline-wrap">
            <h3 class="section-title">{H.timeline}</h3>
            {report.months.map((m) => (
              <section class="month" key={m.month} aria-labelledby={`m-${m.month}`}>
                <header class="month-head">
                  <h4 id={`m-${m.month}`}>{H.monthTitle(monthLabel(m.month))}</h4>
                  <p class="meta">{H.monthTotal(m.count, m.advanced, m.outOfPocket)}</p>
                </header>
                <ol class="timeline">
                  {m.claims.map((c) => <TimelineItem key={c.id} c={c} today={today} lang={lang} />)}
                </ol>
              </section>
            ))}
          </div>
        </>
      )}
    </section>
  );
});

function Breakdown({ breakdown, totals, spellings }: { breakdown: BreakdownDef; totals: Totals; spellings: { store: Map<string, string>; practitioner: Map<string, string>; beneficiary: Map<string, string> } }) {
  const H = strings.history;
  const max = Math.max(...breakdown.rows.map((b) => b.advanced), 1);
  const cells = (x: Totals) => (
    <>
      <td>{x.count}</td><td>{formatMoney(x.advanced)}</td><td>{formatMoney(x.received)}</td><td>{formatMoney(x.remaining)}</td><td>{formatMoney(x.outOfPocket)}</td>
    </>
  );
  return (
    <section class="panel breakdown">
      <h3 class="section-title">{H.breakdown[breakdown.dimension]}</h3>
      <div class="tablewrap" tabIndex={0} role="region" aria-label={H.breakdown[breakdown.dimension]}>
        <table>
          <thead>
            <tr>
              <th scope="col">{H.colName}</th><th scope="col">{H.colCount}</th><th scope="col">{H.colAdvanced}</th>
              <th scope="col">{H.colRefunded}</th><th scope="col">{H.colPending}</th><th scope="col">{H.colCost}</th>
            </tr>
          </thead>
          <tbody>
            {breakdown.rows.map((b) => (
              <tr key={b.key}>
                <th scope="row">
                  <div class="name-cell">
                    <span>{rowName(breakdown.dimension, b, spellings)}</span>
                    <span class="bar" aria-hidden="true"><i style={{ width: `${Math.max(3, (b.advanced / max) * 100)}%` }} /></span>
                  </div>
                </th>
                {cells(b)}
              </tr>
            ))}
            <tr class="total-row">
              <th scope="row">{H.total}</th>{cells(totals)}
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}

const TimelineItem = memo(function TimelineItem({ c, today }: { c: Claim; today: Ymd; lang: string }) {
  const H = strings.history;
  const st = statusOf(c, today);
  const received = claimReceived(c);
  const remaining = claimRemaining(c, today);
  return (
    <li class="tl-item">
      <span class="tl-dot" aria-hidden="true" />
      <div class="tl-main">
        <div class="tl-top">
          <time dateTime={c.date} class="tl-date">{formatDate(c.date)}</time>
          <span class={`pill p-${st}`}>{strings.status[st]}</span>
        </div>
        <p class="tl-title">{c.label}</p>
        <p class="meta">{kindLabel(c)}{c.ref ? ` · ${c.ref}` : ""}</p>
        <dl class="tl-amounts">
          <div><dt>{H.paid}</dt><dd>{formatMoney(c.amount)}</dd></div>
          <div><dt>{H.refundedShort}</dt><dd>{formatMoney(received)}</dd></div>
          <div><dt>{H.toReceive}</dt><dd>{formatMoney(remaining)}</dd></div>
          <div class="cost"><dt>{H.cost}</dt><dd>{formatMoney(outOfPocket(c, today))}</dd></div>
        </dl>
      </div>
    </li>
  );
});
