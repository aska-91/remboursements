import { useEffect, useLayoutEffect, useMemo, useRef } from "preact/hooks";
import { focusNeighbour, showCard, takeShown } from "./focusNext";
import { useSessionState } from "./useSessionState";
import type { Category, Claim, Ymd } from "../domain/types";
import { CATEGORIES } from "../domain/types";
import { LIST_FILTERS, listClaims, matchesFilter, type ListFilter } from "../domain/list";
import type { ClaimActions } from "./claimActions";
import { ClaimCard } from "./ClaimCard";
import { memo } from "./memo";
import { strings } from "./strings";

/** Cards drawn at first, and at each "Show more". */
export const PAGE = 50;

const categoryLabel = (c: Category) => strings.categories[c];

interface Props {
  /** Current language: category names used by the search depend on it. */
  lang: string;
  claims: Claim[];
  today: Ymd;
  actions: ClaimActions;
  onAdd: () => void;
  /** Starts the demo; absent while already in the demo. */
  onDemo?: () => void;
  /** The filters and the search were put back to show an expense just added. */
  onFiltersCleared: () => void;
}

export const ClaimList = memo(function ClaimList({ lang, claims, today, actions, onAdd, onDemo, onFiltersCleared }: Props) {
  const [filter, setFilterState] = useSessionState<ListFilter>("list.filter", "in_progress");
  const [search, setSearchState] = useSessionState("list.search", "");
  const [category, setCategoryState] = useSessionState<Category | "all">("list.category", "all");
  const [limit, setLimit] = useSessionState("list.limit", PAGE);
  // Another question asked to the list: it starts from its top again.
  const setFilter = (f: ListFilter) => { setFilterState(f); setLimit(PAGE); };
  const setSearch = (s: string) => { setSearchState(s); setLimit(PAGE); };
  const setCategory = (c: Category | "all") => { setCategoryState(c); setLimit(PAGE); };

  const rows = useMemo(
    () => listClaims(claims, { filter, search, category, categoryLabel }, today),
    [claims, filter, search, category, today, lang],
  );
  const counts = useMemo(
    () => Object.fromEntries(LIST_FILTERS.map((f) => [f, claims.filter((c) => matchesFilter(c, f, today)).length])),
    [claims, today],
  );

  const section = useRef<HTMLElement>(null);
  /** The card to go to once it is drawn: the first one added by "Show more", or an expense just added or changed. */
  const firstNew = useRef("");
  useEffect(() => {
    focusNeighbour(section.current);
    const target = takeShown();
    const claim = target && claims.find((c) => c.id === target.id);
    if (!target || !claim) return;
    const place = (list: Claim[]) => list.findIndex((c) => c.id === target.id);
    let at = place(rows);
    if (at < 0) {
      // Changed, and no longer of this view: the view is left as it was chosen. Just added, it must be seen: the search and
      // the filters that hide it are put back.
      if (!target.added) return;
      const f = matchesFilter(claim, filter, today) ? filter : matchesFilter(claim, "in_progress", today) ? "in_progress" : "all";
      setFilterState(f); setSearchState(""); setCategoryState("all");
      onFiltersCleared();
      at = place(listClaims(claims, { filter: f, search: "", category: "all", categoryLabel }, today));
    } else if (at < limit) return showCard(target.id);
    firstNew.current = target.id;
    setLimit(Math.max(limit, Math.ceil((at + 1) / PAGE) * PAGE));
  }, [claims]);
  // "Show more" may go away once everything is shown, and what it added is above it: the focus goes to the first card added.
  useLayoutEffect(() => {
    const id = firstNew.current;
    firstNew.current = "";
    if (id) showCard(id);
  }, [limit, filter, search, category]);
  const shown = rows.slice(0, limit);
  const more = Math.min(PAGE, rows.length - shown.length);

  return (
    <section class="list-section" ref={section} aria-label={strings.listLabel}>
      <div class="filters" role="search" aria-label={strings.filtersLabel}>
        <div class="seg">
          {LIST_FILTERS.map((f) => (
            <button key={f} type="button" class="chip" aria-pressed={filter === f} onClick={() => setFilter(f)}>
              {strings.filters[f]}
              <span class="c">{counts[f]}</span>
            </button>
          ))}
        </div>
        <input type="search" placeholder={strings.searchPlaceholder} aria-label={strings.searchLabel} value={search}
          onInput={(e) => setSearch((e.target as HTMLInputElement).value)} />
        <select aria-label={strings.categoryLabel} value={category} onChange={(e) => setCategory((e.target as HTMLSelectElement).value as Category | "all")}>
          <option value="all">{strings.allCategories}</option>
          {CATEGORIES.map((c) => <option key={c} value={c}>{strings.categories[c]}</option>)}
        </select>
      </div>

      {/* The number only: the list itself would be read out whole at each change. */}
      <p class="sr-only" role="status">{strings.listCount(shown.length, rows.length)}</p>
      <div class="list">
        {rows.length ? (
          shown.map((c) => <ClaimCard key={c.id} c={c} today={today} actions={actions} />)
        ) : (
          <div class="empty">
            <p>{claims.length ? strings.emptyView : strings.emptyAll}</p>
            {!claims.length && (
              <div class="row end">
                <button type="button" class="btn primary" onClick={onAdd}>{strings.addFirst}</button>
                {onDemo && <button type="button" class="btn" onClick={onDemo}>{strings.demo.seeSample}</button>}
              </div>
            )}
          </div>
        )}
      </div>
      {more > 0 && (
        <div class="list-more">
          <span class="meta">{strings.listCount(shown.length, rows.length)}</span>
          <button type="button" class="btn" onClick={() => { firstNew.current = rows[limit]!.id; setLimit(limit + PAGE); }}>{strings.showMore(more)}</button>
        </div>
      )}
    </section>
  );
});
