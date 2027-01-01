import { useEffect, useRef, useState } from "preact/hooks";
import type { Attachment, Claim, DocEntry } from "../domain/types";
import { docCounts, suggestionKind } from "../domain/documents";
import { formatDate, toYmd } from "../domain/dates";
import { normKey } from "../domain/normKey";
import type { DocActions, FilesState } from "./claimActions";
import { strings } from "./strings";

/**
 * The optional documents of an expense: folded, with a plain count and no colour that would look like something to do.
 * What it holds is only drawn (and the device only asked about the files) once it is unfolded.
 */
export function DocsSection({ c, actions }: { c: Claim; actions: DocActions }) {
  const S = strings.docs;
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const n = docCounts(c);
  // The button of what was just removed is gone, and the focus with it: it goes back to the title of the section.
  const before = useRef(n.docs + n.files);
  useEffect(() => {
    if (open && n.docs + n.files < before.current && (!document.activeElement || document.activeElement === document.body)) toggle.current?.focus();
    before.current = n.docs + n.files;
  }, [n.docs, n.files]);
  const badge = S.badge(n.docs, n.sent, n.files);
  const id = `docs-${c.id}`;
  return (
    <div class="docs">
      <button type="button" class="docs-toggle" ref={toggle} aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}>
        {S.title}{badge && ` (${badge})`}
      </button>
      {open && <Body id={id} c={c} actions={actions} />}
    </div>
  );
}

function Body({ id, c, actions }: { id: string; c: Claim; actions: DocActions }) {
  const S = strings.docs;
  const docs = c.docs ?? [];
  const files = c.attachments ?? [];
  const [state, setState] = useState<FilesState | null>(null);
  const [working, setWorking] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  useEffect(() => {
    let here = true;
    void actions.state(c).then((s) => { if (here) setState(s); });
    return () => { here = false; };
  }, [c.attachments, working]);

  const taken = new Set(docs.map((d) => normKey(d.label)));
  const offered = S.suggestions[suggestionKind(c.category)].filter((s) => !taken.has(normKey(s)));
  const chosen = async (input: HTMLInputElement) => {
    const list = [...(input.files ?? [])];
    input.value = ""; // the same file can be chosen again
    if (!list.length || working) return;
    setWorking(true);
    try {
      await actions.attach(c, list);
    } finally {
      setWorking(false);
    }
  };
  return (
    <div class="docs-body" id={id}>
      <p class="hint">{S.optional}</p>
      {docs.length > 0 && (
        <ul class="docs-list" aria-label={S.checklist}>
          {docs.map((d) => <Entry key={d.id} d={d} c={c} actions={actions} />)}
        </ul>
      )}
      <div class="row" role="group" aria-label={S.suggestionsLabel}>
        {offered.map((s) => <button key={s} type="button" class="btn small" onClick={() => actions.add(c, s)}>+ {s}</button>)}
        <button type="button" class="btn small" onClick={() => actions.addOther(c)}>{S.other}</button>
      </div>
      {files.length > 0 && (
        <ul class="docs-list" aria-label={S.files}>
          {files.map((f) => <FileRow key={f.id} f={f} c={c} here={!state || state.present.has(f.id)} actions={actions} />)}
        </ul>
      )}
      <div class="row">
        <button type="button" class="btn small" disabled={working} onClick={() => picker.current?.click()}>{S.attach}</button>
        <button type="button" class="btn small touch-only" disabled={working} onClick={() => camera.current?.click()}>{S.takePhoto}</button>
        <span class="hint" role="status">{working ? S.working : ""}</span>
      </div>
      <input ref={picker} type="file" class="docs-picker" accept="image/*,application/pdf" multiple hidden onChange={(e) => void chosen(e.currentTarget)} />
      <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(e) => void chosen(e.currentTarget)} />
      <p class="hint">{S.hint}{state && state.count > 0 && ` ${S.space(state.count, S.size(state.bytes), state.left === undefined ? "" : S.size(state.left))}`}</p>
    </div>
  );
}

function Entry({ d, c, actions }: { d: DocEntry; c: Claim; actions: DocActions }) {
  const S = strings.docs;
  return (
    <li class="docs-row">
      <label class="chk">
        {/* Refused (the clock is wrong): nothing is drawn again, so the box is put back by hand. The same below. */}
        <input type="checkbox" checked={d.sent} onChange={(e) => { const box = e.currentTarget; if (!actions.setSent(c, d, box.checked)) box.checked = d.sent; }} />
        <span>{d.label}{d.sent && d.sentDate && <span class="meta"> · {S.sentOn(d.sentDate)}</span>}</span>
      </label>
      <span class="acts">
        <button type="button" class="btn small" aria-label={S.renameAria(d.label)} onClick={() => actions.rename(c, d)}>{S.rename}</button>
        <button type="button" class="btn small" aria-label={S.removeAria(d.label)} onClick={() => actions.remove(c, d)}>{S.remove}</button>
      </span>
    </li>
  );
}

function FileRow({ f, c, here, actions }: { f: Attachment; c: Claim; here: boolean; actions: DocActions }) {
  const S = strings.docs;
  const docs = c.docs ?? [];
  const under = docs.some((d) => d.id === f.docId) ? f.docId : "";
  return (
    <li class="docs-row">
      <div class="docs-file">
        <span class="docs-name">{f.name}</span>
        <span class="meta">{S.fileLine(S.size(f.size), f.addedAt ? formatDate(toYmd(f.addedAt)) : "?")}</span>
        {!here && <span class="meta">{S.notHere}</span>}
        {docs.length > 0 && (
          <select aria-label={S.filedUnder(f.name)} value={under} onChange={(e) => { const list = e.currentTarget; if (!actions.link(c, f, list.value)) list.value = under; }}>
            <option value="">{S.filedNone}</option>
            {docs.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
          </select>
        )}
      </div>
      <span class="acts">
        {here && <button type="button" class="btn small" aria-label={S.viewAria(f.name)} onClick={() => actions.view(c, f)}>{S.view}</button>}
        <button type="button" class="btn small" aria-label={S.deleteFileAria(f.name)} onClick={() => actions.deleteFile(c, f, here)}>{S.deleteFile}</button>
      </span>
    </li>
  );
}
