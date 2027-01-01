import { useMemo, useRef, useState } from "preact/hooks";
import type { Category, Claim, Group, RefundMode, Source, Ymd } from "../../domain/types";
import { DEFAULT_DELAY_DAYS, GROUPS, HEALTH_CATEGORIES, REFUND_MODES, SHOP_CATEGORY, SOURCES, categoriesOf, groupOf } from "../../domain/types";
import { beneficiaryChoices, practitionerChoices, projectChoices, storeChoices, subcategoryChoices } from "../../domain/report";
import { blankItem, copyInput, defaultClaimBy, defaultDue, defaultItems, defaultSource, isLocked, newId, type ClaimInput } from "../../domain/actions";
import { labelChoices, latestByLabel } from "../../domain/list";
import { addDays, MAX_DATE, MIN_DATE } from "../../domain/dates";
import { cleanLabel, MAX_DOCS, MAX_LABEL, suggestionKind } from "../../domain/documents";
import { normKey } from "../../domain/normKey";
import { parseTypedAmount, toEuros } from "../../domain/money";
import { AmountField, amountError } from "../components/AmountField";
import { Dialog } from "../components/Dialog";
import { whyRefused } from "../clockRefused";
import { strings } from "../strings";
import { useFormError } from "../formError";


/** One editable refund line. Amounts stay as typed text until saving. */
interface Row {
  id: string;
  source: Source;
  expected: string;
  due: Ymd;
  /** The user changed the date: stop recomputing it from the source. */
  dueTouched: boolean;
  /** Something was already received on this line (editing). */
  hasReceipt: boolean;
  /** Received or refused: part of the history, cannot be removed. */
  locked: boolean;
}

const eurosText = (cents: number) => (cents ? String(toEuros(cents)) : "");
/** The amount typed; 0 while it is not readable (saving is refused in that case). */
const centsOf = (text: string) => parseTypedAmount(text) ?? 0;

function rowsFor(category: Category, date: Ymd, amount: string): Row[] {
  return defaultItems(category, date, centsOf(amount)).map((i) => ({
    id: i.id, source: i.source, expected: eurosText(i.expected), due: i.due, dueTouched: false, hasReceipt: false, locked: false,
  }));
}

interface Props {
  /** Expense to edit, or undefined for a new one. */
  claim?: Claim;
  /** A new expense modelled on this one (Duplicate). */
  copyOf?: Claim;
  /** All expenses, to suggest stores and sub-categories already used. */
  claims: Claim[];
  today: Ymd;
  onSave: (input: ClaimInput) => void;
  onClose: () => void;
}

export function ClaimForm({ claim, copyOf, claims, today, onSave, onClose }: Props) {
  const editing = !!claim;
  // A copy starts from the model's values, with today's date and nothing received.
  const init = useMemo(() => (copyOf ? copyInput(copyOf, today) : undefined), [copyOf, today]);
  const [date, setDate] = useState(claim?.date ?? init?.date ?? today);
  const [category, setCategory] = useState<Category>(claim?.category ?? init?.category ?? HEALTH_CATEGORIES[0]);
  const [store, setStore] = useState(claim?.store ?? init?.store ?? "");
  const [practitioner, setPractitioner] = useState(claim?.practitioner ?? init?.practitioner ?? "");
  const [subcategory, setSubcategory] = useState(claim?.subcategory ?? init?.subcategory ?? "");
  const [beneficiary, setBeneficiary] = useState(claim?.beneficiary ?? init?.beneficiary ?? "");
  const [project, setProject] = useState(claim?.project ?? init?.project ?? "");
  const [label, setLabel] = useState(claim?.label ?? init?.label ?? "");
  const [amount, setAmount] = useState(claim ? eurosText(claim.amount) : init ? eurosText(init.amount) : "");
  const [ref, setRef] = useState(claim?.ref ?? "");
  const [notes, setNotes] = useState(claim?.notes ?? "");
  const [returnBy, setReturnBy] = useState(claim?.returnBy ?? "");
  const [returnedDate, setReturnedDate] = useState(claim?.returnedDate ?? "");
  const [tracking, setTracking] = useState(claim?.tracking ?? "");
  const [refundMode, setRefundMode] = useState<RefundMode>(claim?.refundMode ?? init?.refundMode ?? REFUND_MODES[0]);
  const [needsRequest, setNeedsRequest] = useState(claim?.needsRequest ?? init?.needsRequest ?? false);
  const [claimBy, setClaimBy] = useState(claim?.claimBy ?? init?.claimBy ?? "");
  /** The user set the claim deadline himself: stop recomputing it from the expense date. */
  const [claimByTouched, setClaimByTouched] = useState(!!claim);
  /** The user chose a family, type, store, sub-category, refund mode or claim option: the prefill must respect it. */
  const [classTouched, setClassTouched] = useState(false);
  const amountInput = useRef<HTMLInputElement>(null);
  /** When the fields were last filled in from an earlier expense (see `submit`). */
  const prefilledAt = useRef(0);
  const [sentDate, setSentDate] = useState(claim?.sentDate ?? "");
  const [rows, setRows] = useState<Row[]>(() =>
    claim
      ? claim.items.map((i) => ({
          id: i.id, source: i.source, expected: eurosText(i.expected), due: i.due, dueTouched: true, hasReceipt: i.received != null, locked: isLocked(i),
        }))
      : init
        ? init.items.map((i) => ({ id: i.id, source: i.source, expected: eurosText(i.expected), due: i.due, dueTouched: false, hasReceipt: false, locked: false }))
        : rowsFor(HEALTH_CATEGORIES[0], today, ""),
  );
  /** Set when the fields were filled in from an earlier expense with the same description. */
  const [prefilledFrom, setPrefilledFrom] = useState<Claim | null>(null);
  const shop = category === SHOP_CATEGORY;
  const group = groupOf(category);
  const labelSuggestions = useMemo(() => (editing || copyOf ? [] : labelChoices(claims)), [claims, editing, copyOf]);
  const storeSuggestions = useMemo(() => storeChoices(claims).filter((c) => c.key), [claims]);
  const practitionerSuggestions = useMemo(() => practitionerChoices(claims).filter((c) => c.key), [claims]);
  // Ready-made names of the chosen family, then the ones already used (without repeating a name).
  const subSuggestions = useMemo(() => {
    const used = subcategoryChoices(claims, [group]).filter((c) => c.key).map((c) => c.label);
    const ready = group === "health" ? [] : strings.form.suggestions[group];
    const seen = new Set<string>();
    return [...used, ...ready].filter((s) => { const k = s.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
  }, [claims, group]);
  const projectSuggestions = useMemo(() => projectChoices(claims).filter((c) => c.key), [claims]);
  const beneficiarySuggestions = useMemo(() => beneficiaryChoices(claims).filter((c) => c.key), [claims]);
  /** Where a claim to send by hand makes sense: care, a trip (grant) and the free family. */
  const showRequest = !shop && (group === "health" || group === "travel" || group === "other");

  const val = (f: (v: string) => void) => (e: Event) => f((e.target as HTMLInputElement).value);
  const setRow = (id: string, patch: Partial<Row>) => setRows(rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));

  const changeGroup = (g: Group) => {
    setClassTouched(true);
    // The type is kept when it already belongs to the family; otherwise the first one of the family.
    changeCategory(g === group ? category : categoriesOf(g)[0]!);
  };
  /** The expected dates and the claim deadline follow the expense date, unless set by hand. */
  const changeDate = (v: string) => {
    setDate(v);
    if (!v) return;
    if (!shop) setRows(rows.map((r) => (!r.dueTouched && !r.hasReceipt ? { ...r, due: defaultDue(r.source, v, category) } : r)));
    if (needsRequest && !claimByTouched) setClaimBy(defaultClaimBy(v));
  };
  const changeCategory = (c: Category) => {
    setClassTouched(true);
    setCategory(c);
    const leavingReturn = category === SHOP_CATEGORY && c !== SHOP_CATEGORY;
    let next: Row[];
    if (editing) {
      // Editing keeps the user's lines, with two exceptions that keep the refund consistent:
      // a purchase turned into a return needs its Retailer line, and a return turned into a kept purchase loses its unreceived one.
      if (c === SHOP_CATEGORY && rows.length === 0) next = rowsFor(c, date, amount);
      else if (leavingReturn) next = rows.filter((r) => r.locked || r.hasReceipt || r.source !== "retailer");
      else next = rows;
    } else {
      // New expense: pre-fill the lines that fit the category, unless they would be the same kind of lines
      // (e.g. General practitioner to Specialist): then what was typed is kept.
      const fresh = rowsFor(c, date, amount);
      const same = fresh.length === rows.length && fresh.every((r, i) => r.source === rows[i]!.source);
      next = same ? rows : fresh;
    }
    // A claim to send is a refund to follow: keep one line for it, or drop the box where it no longer applies.
    const requestApplies = c !== SHOP_CATEGORY && ["health", "travel", "other"].includes(groupOf(c));
    if (needsRequest && !requestApplies) setNeedsRequest(false);
    else if (needsRequest && next.length === 0) {
      const source = defaultSource(c);
      const i = blankItem(source, defaultDue(source, date || today, c));
      next = [{ id: newId(), source: i.source, expected: "", due: i.due, dueTouched: false, hasReceipt: false, locked: false }];
    }
    setRows(next);
  };
  const changeAmount = (v: string) => {
    setAmount(v);
    // New return with its single Retailer line: the refund follows the price paid.
    if (shop && !editing && rows.length === 1) setRows([{ ...rows[0]!, expected: v }]);
  };
  const changeNeedsRequest = (checked: boolean) => {
    setClassTouched(true);
    setNeedsRequest(checked);
    if (checked && !claimBy) setClaimBy(defaultClaimBy(date || today));
    // A claim to send is a refund to follow: start a line, or the expense would stay "pending" with nothing expected.
    if (checked && rows.length === 0) addRow();
  };
  const changeSource = (r: Row, source: Source) => {
    const recompute = !r.dueTouched && !r.hasReceipt && !shop;
    setRow(r.id, { source, ...(recompute ? { due: addDays(date || today, DEFAULT_DELAY_DAYS[source]) } : {}) });
  };
  const addRow = () => {
    const source = defaultSource(category);
    const i = blankItem(source, defaultDue(source, date || today, category));
    setRows([...rows, { id: newId(), source: i.source, expected: "", due: i.due, dueTouched: false, hasReceipt: false, locked: false }]);
  };

  /** The optional checklist of documents of a new expense; null until it is asked for. Afterwards it lives on the card. */
  const [docLabels, setDocLabels] = useState<string[] | null>(null);
  const [docTyped, setDocTyped] = useState("");
  const withDoc = (label: string): string[] => {
    const text = cleanLabel(label), list = docLabels ?? [];
    return !text || list.length >= MAX_DOCS || list.some((x) => normKey(x) === normKey(text)) ? list : [...list, text];
  };
  const docInput = useRef<HTMLInputElement>(null);
  const addTypedDoc = () => { setDocLabels(withDoc(docTyped)); setDocTyped(""); };

  const [error, setError, tries] = useFormError();
  /** Lines added or removed with a button count as something entered too (typing is noticed by the dialog itself). */
  const form = useRef<HTMLFormElement>(null);
  const markDirty = () => form.current?.closest("dialog")?.setAttribute("data-dirty", "");
  /** A save was refused because of an amount: every wrong one says so. */
  const [amountsRefused, setAmountsRefused] = useState(false);
  /**
   * Leaving the description field with the exact description of an earlier expense fills in the
   * rest from it (type, store, amount, refund lines), as long as nothing has been entered yet.
   */
  const prefillFromLabel = () => {
    if (editing || copyOf) return;
    // Only when the form is still as it was opened: never replace a family, type, store or amount already chosen.
    const nothingEntered = !amount && rows.every((r) => !r.expected) && !classTouched;
    const found = latestByLabel(claims, label);
    if (!found || !nothingEntered) return;
    const c = copyInput(found, date || today);
    setCategory(c.category);
    setStore(c.store);
    setSubcategory(c.subcategory);
    setPractitioner(c.practitioner);
    setBeneficiary(c.beneficiary);
    setProject(c.project);
    setAmount(eurosText(c.amount));
    setRefundMode(c.refundMode);
    setNeedsRequest(c.needsRequest);
    setClaimBy(c.claimBy);
    setRows(c.items.map((i) => ({ id: i.id, source: i.source, expected: eurosText(i.expected), due: i.due, dueTouched: false, hasReceipt: false, locked: false })));
    setPrefilledFrom(found);
    prefilledAt.current = Date.now();
  };

  const submit = (e: Event) => {
    e.preventDefault();
    // Enter in the description fills the form in and submits it in the same breath: stop there,
    // so that the values are seen before anything is saved (a second Save goes through).
    if (Date.now() - prefilledAt.current < 600) {
      prefilledAt.current = 0;
      amountInput.current?.focus();
      return;
    }
    // Whitespace-only text passes the browser's "required" check: refuse it here, with a message.
    if (!label.trim()) return setError(strings.form.labelRequired);
    if (shop && !store.trim()) return setError(strings.form.storeRequired);
    const firstWrong = [amountError(amount, { required: true }), ...rows.map((r) => amountError(r.expected))].findIndex((m) => m);
    if (firstWrong >= 0) {
      setAmountsRefused(true);
      setError("");
      // The amount paid comes first in the form, then one amount per line.
      (e.currentTarget as HTMLFormElement).querySelectorAll<HTMLElement>("input.amount")[firstWrong]?.focus();
      return;
    }
    const request = showRequest && needsRequest;
    try {
      onSave({
        date, label, category, store, practitioner, subcategory, beneficiary, project, amount: centsOf(amount), ref, notes, returnBy, returnedDate, tracking, refundMode,
        needsRequest: request, claimBy: request ? claimBy : "", sentDate: request ? sentDate : "",
        items: rows.map((r) => ({ id: r.id, source: r.source, expected: centsOf(r.expected), due: r.due })),
        // A name typed without pressing Add counts too.
        ...(docLabels ? { docLabels: withDoc(docTyped) } : {}),
      });
    } catch (e) {
      // Nothing was saved: keep the form open so that the entry is not lost.
      return setError(whyRefused(e, strings.form.saveFailed));
    }
    onClose();
  };

  return (
    <Dialog title={editing ? strings.form.editTitle : copyOf ? strings.form.copyTitle : strings.form.newTitle} size="wide" onClose={onClose}>
      <form class="stack" onSubmit={submit} ref={form}>
        {copyOf && <p class="hint" role="status">{strings.form.copiedFrom(copyOf.label, copyOf.date)}</p>}
        <div class="grid2">
          <label class="f">{strings.form.date}<input type="date" required min={MIN_DATE} max={MAX_DATE} value={date} onInput={val(changeDate)} /></label>
          <label class="f">
            {strings.form.family}
            <select value={group} onChange={val((v) => changeGroup(v as Group))}>
              {GROUPS.map((g) => <option key={g} value={g}>{strings.groups[g]}</option>)}
            </select>
          </label>
        </div>
        {categoriesOf(group).length > 1 && (
          <div class="grid2">
            <label class="f">
              {group === "health" ? strings.form.healthType : strings.form.kind}
              <select value={category} onChange={val((v) => changeCategory(v as Category))}>
                {categoriesOf(group).map((c) => <option key={c} value={c}>{strings.categories[c]}</option>)}
              </select>
            </label>
            {group === "health" && <label class="f">
              {strings.form.practitioner}
              <input type="text" maxLength={60} list="practitioner-suggestions" placeholder={strings.form.practitionerPlaceholder} autoComplete="off"
                value={practitioner} onInput={val((v) => { setClassTouched(true); setPractitioner(v); })} />
            </label>}
          </div>
        )}
        {group === "shopping" && (
          <div class="f-group">
            <label class="f">
              {strings.form.store}
              <input type="text" required={shop} maxLength={60} list="store-suggestions" placeholder={strings.form.storePlaceholder} autoComplete="off" aria-describedby="store-hint" value={store} onInput={val((v) => { setClassTouched(true); setStore(v); })} />
            </label>
            <p class="hint" id="store-hint">{strings.form.storeHint}</p>
          </div>
        )}
        {group !== "health" && (
          <label class="f">
            {strings.form.subcategory}
            <input type="text" maxLength={60} list="subcategory-suggestions" placeholder={strings.form.subcategoryPlaceholders[group]} autoComplete="off" value={subcategory} onInput={val((v) => { setClassTouched(true); setSubcategory(v); })} />
          </label>
        )}
        <label class="f">
          {strings.form.beneficiary}
          <input type="text" maxLength={60} list="beneficiary-suggestions" placeholder={strings.form.beneficiaryPlaceholder} autoComplete="off" value={beneficiary} onInput={val((v) => { setClassTouched(true); setBeneficiary(v); })} />
        </label>
        {group !== "health" && (
          <label class="f">
            {strings.form.project}
            <input type="text" maxLength={60} list="project-suggestions" placeholder={strings.form.projectPlaceholder} autoComplete="off" value={project} onInput={val((v) => { setClassTouched(true); setProject(v); })} />
          </label>
        )}
        {prefilledFrom && <p class="hint" role="status">{strings.form.prefilled(prefilledFrom.label, prefilledFrom.date)}</p>}
        <datalist id="label-suggestions">{labelSuggestions.map((l) => <option key={l} value={l} />)}</datalist>
        <datalist id="practitioner-suggestions">{practitionerSuggestions.map((c) => <option key={c.key} value={c.label} />)}</datalist>
        <datalist id="store-suggestions">{storeSuggestions.map((c) => <option key={c.key} value={c.label} />)}</datalist>
        <datalist id="subcategory-suggestions">{subSuggestions.map((s) => <option key={s} value={s} />)}</datalist>
        <datalist id="project-suggestions">{projectSuggestions.map((c) => <option key={c.key} value={c.label} />)}</datalist>
        <datalist id="beneficiary-suggestions">{beneficiarySuggestions.map((c) => <option key={c.key} value={c.label} />)}</datalist>
        <label class="f">
          {strings.form.label}
          <input type="text" required maxLength={120} list={editing || copyOf ? undefined : "label-suggestions"} placeholder={strings.form.labelPlaceholder} data-autofocus value={label} autoComplete="off"
            onInput={val(setLabel)} onChange={prefillFromLabel} />
        </label>
        <div class="grid2">
          <AmountField label={strings.form.amount} required inputRef={amountInput} value={amount} onInput={changeAmount} showError={amountsRefused} />
          <label class="f">{strings.form.ref}<input type="text" maxLength={60} value={ref} onInput={val(setRef)} /></label>
        </div>

        {shop ? (
          <fieldset class="block">
            <legend>{strings.form.returnBlock}</legend>
            <div class="grid2">
              <label class="f">{strings.form.returnBy}<input type="date" min={MIN_DATE} max={MAX_DATE} value={returnBy} onInput={val(setReturnBy)} /></label>
              <label class="f">
                {strings.form.refundMode}
                <select value={refundMode} onChange={val((v) => { setClassTouched(true); setRefundMode(v as RefundMode); })}>
                  {REFUND_MODES.map((m) => <option key={m} value={m}>{strings.refundModeOptions[m]}</option>)}
                </select>
              </label>
              <label class="f">{strings.form.returnedDate}<input type="date" min={MIN_DATE} max={MAX_DATE} value={returnedDate} onInput={val(setReturnedDate)} /></label>
              <label class="f">{strings.form.tracking}<input type="text" maxLength={60} value={tracking} onInput={val(setTracking)} /></label>
            </div>
            <p class="hint">{strings.form.returnHint}</p>
          </fieldset>
        ) : showRequest && (
          <div class="block">
            <label class="chk">
              <input type="checkbox" checked={needsRequest} onChange={(e) => changeNeedsRequest((e.target as HTMLInputElement).checked)} />
              <span>{group === "health" ? strings.form.needsRequest : strings.form.needsRequestOther}</span>
            </label>
            {needsRequest && (
              <>
                <div class="grid2">
                  <label class="f">{strings.form.claimBy}<input type="date" min={MIN_DATE} max={MAX_DATE} value={claimBy} onInput={val((v) => { setClaimBy(v); setClaimByTouched(true); })} /></label>
                  <label class="f">{strings.form.sentDate}<input type="date" min={MIN_DATE} max={MAX_DATE} value={sentDate} onInput={val(setSentDate)} /></label>
                </div>
                <p class="hint">{group === "health" ? strings.form.requestHint : strings.form.requestHintOther}</p>
              </>
            )}
          </div>
        )}

        <fieldset class="lines">
          <div class="row spread">
            <legend>{strings.form.refundsBlock}</legend>
            <button type="button" class="btn small" onClick={() => { markDirty(); addRow(); }}>{strings.form.addLine}</button>
          </div>
          {rows.map((r, k) => (
            <div class="exp-row" key={r.id} role="group" aria-label={strings.form.lineLabel(k + 1)}>
              <label class="f">
                {strings.form.source}
                <select value={r.source} onChange={val((v) => changeSource(r, v as Source))}>
                  {SOURCES.map((s) => <option key={s} value={s}>{strings.sources[s]}</option>)}
                </select>
              </label>
              <AmountField label={strings.form.expected} value={r.expected} onInput={(v) => setRow(r.id, { expected: v })} showError={amountsRefused} />
              <label class="f">
                {strings.form.due}
                <input type="date" min={MIN_DATE} max={MAX_DATE} value={r.due} onInput={val((v) => setRow(r.id, { due: v, dueTouched: true }))} />
              </label>
              {r.locked ? (
                <p class="hint rm" id={`locked-${r.id}`}>{strings.form.lockedLine}</p>
              ) : (
                <button type="button" class="btn small rm" onClick={() => { markDirty(); setRows(rows.filter((x) => x.id !== r.id)); }}>
                  {strings.form.removeLine}
                </button>
              )}
            </div>
          ))}
          <p class="hint">{strings.form.refundsHint}</p>
        </fieldset>

        {!editing && (docLabels ? (
          <fieldset class="block docs-form">
            <legend>{strings.docs.formLegend}</legend>
            {docLabels.length > 0 && (
              <ul class="docs-list" aria-label={strings.docs.checklist}>
                {docLabels.map((l) => (
                  <li key={l} class="docs-row">
                    <span>{l}</span>
                    <button type="button" class="btn small" aria-label={strings.docs.removeAria(l)} onClick={() => { markDirty(); setDocLabels(docLabels.filter((x) => x !== l)); docInput.current?.focus(); }}>{strings.docs.remove}</button>
                  </li>
                ))}
              </ul>
            )}
            <div class="row" role="group" aria-label={strings.docs.suggestionsLabel}>
              {strings.docs.suggestions[suggestionKind(category)].filter((s) => !docLabels.some((x) => normKey(x) === normKey(s))).map((s) => (
                <button key={s} type="button" class="btn small" onClick={() => { markDirty(); setDocLabels(withDoc(s)); docInput.current?.focus(); }}>+ {s}</button>
              ))}
            </div>
            <div class="docs-add">
              <label class="f">{strings.docs.name}
                {/* Enter adds the name; it must not save the expense. */}
                <input ref={docInput} type="text" maxLength={MAX_LABEL} autoComplete="off" value={docTyped} onInput={val(setDocTyped)}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addTypedDoc(); } }} />
              </label>
              <button type="button" class="btn" onClick={() => { addTypedDoc(); docInput.current?.focus(); }}>{strings.docs.add}</button>
            </div>
            <p class="hint">{strings.docs.formHint}</p>
          </fieldset>
        ) : (
          <div class="row"><button type="button" class="btn small" onClick={() => { setDocLabels([]); requestAnimationFrame(() => docInput.current?.focus()); }}>{strings.docs.formAdd}</button></div>
        ))}

        <label class="f">{strings.form.notes}<textarea rows={2} maxLength={400} value={notes} onInput={val(setNotes)} /></label>
        {error && <p key={tries} class="hint warn" role="alert">{error}</p>}
        <div class="row end">
          <button type="button" class="btn" onClick={onClose}>{strings.dialog.cancel}</button>
          <button type="submit" class="btn primary">{strings.form.save}</button>
        </div>
      </form>
    </Dialog>
  );
}
