import { useEffect, useRef, useState } from "preact/hooks";
import type { Attachment, Claim, DocEntry } from "../domain/types";
import { docCounts, suggestionKind } from "../domain/documents";
import { formatDate, toYmd } from "../domain/dates";
import { normKey } from "../domain/normKey";
import type { DocActions, FilesState } from "./claimActions";
import { pickingOver, pickingStarted } from "./dirty";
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
  const id = `docs-${c.id}`;
  // The button just pressed is gone (what it was about was removed, or its suggestion is taken), and the focus with it: it
  // goes to the document added, else back to the title of the section.
  const before = useRef(n);
  useEffect(() => {
    const was = before.current;
    before.current = n;
    if (!open || (document.activeElement && document.activeElement !== document.body)) return;
    if (n.docs > was.docs) document.querySelector<HTMLElement>(`#${CSS.escape(id)} .docs-row:last-child input`)?.focus();
    else if (n.docs < was.docs || n.files < was.files) toggle.current?.focus();
  }, [n.docs, n.files]);
  const badge = S.badge(n.docs, n.sent, n.files);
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
  // The browser says when nothing was chosen. Not an event that the types of the page know on this element.
  useEffect(() => {
    const inputs = [picker.current, camera.current];
    for (const i of inputs) i?.addEventListener("cancel", pickingOver);
    return () => { for (const i of inputs) i?.removeEventListener("cancel", pickingOver); };
  }, []);
  const choose = (input: HTMLInputElement | null) => {
    if (working || !input) return;
    pickingStarted();
    input.click();
  };
  // `actions` changes when files arrived by another way (a backup was imported).
  useEffect(() => {
    let here = true;
    void actions.state(c).then((s) => { if (here) setState(s); });
    return () => { here = false; };
  }, [c.attachments, working, actions]);

  const taken = new Set(docs.map((d) => normKey(d.label)));
  const offered = S.suggestions[suggestionKind(c.category)].filter((s) => !taken.has(normKey(s)));
  const chosen = async (input: HTMLInputElement) => {
    const list = [...(input.files ?? [])];
    input.value = ""; // the same file can be chosen again
    if (!list.length || working) return pickingOver();
    setWorking(true);
    try {
      const done = actions.attach(c, list);
      pickingOver(); // from now on, files are being added
      await done;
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
        <button type="button" class="btn small" aria-disabled={working} onClick={() => choose(picker.current)}>{S.attach}</button>
        <button type="button" class="btn small touch-only" aria-disabled={working} onClick={() => choose(camera.current)}>{S.takePhoto}</button>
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
