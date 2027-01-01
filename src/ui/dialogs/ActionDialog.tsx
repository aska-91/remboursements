import { useState } from "preact/hooks";
import { Dialog } from "../components/Dialog";
import { MAX_DATE, MIN_DATE } from "../../domain/dates";
import { strings } from "../strings";
import { useFormError } from "../formError";

export interface ActionValues {
  date: string;
  text: string;
  date2: string;
}

/** A small form with up to: one date, one text, a second date. Mirrors the prototype's generic action window. */
export interface ActionConfig {
  title: string;
  info?: string;
  date?: { label: string; value: string };
  /** `short`: a name on one line, already filled in when it is being changed. */
  text?: { label: string; required?: boolean; value?: string; short?: number };
  /** `follows`: recompute this date from the first one until the user edits it. */
  date2?: { label: string; value: string; follows?: (date: string) => string };
  okLabel: string;
  /** False when nothing was recorded because the clock is wrong: the window stays open with what was typed. */
  onOk: (v: ActionValues) => boolean;
}

export function ActionDialog({ cfg, onClose }: { cfg: ActionConfig; onClose: () => void }) {
  const [v, setV] = useState<ActionValues>({ date: cfg.date?.value ?? "", text: cfg.text?.value ?? "", date2: cfg.date2?.value ?? "" });
  const [date2Touched, setDate2Touched] = useState(false);
  const [error, setError, tries] = useFormError();
  const set = (k: keyof ActionValues) => (e: Event) => {
    const value = (e.target as HTMLInputElement).value;
    const next = { ...v, [k]: value };
    if (k === "date2") setDate2Touched(true);
    if (k === "date" && value && !date2Touched && cfg.date2?.follows) next.date2 = cfg.date2.follows(value);
    setV(next);
    setError("");
  };
  // Focus the field the user has to fill, otherwise the OK button.
  const focusText = !!cfg.text?.required;
  return (
    <Dialog title={cfg.title} info={cfg.info} onClose={onClose}>
      <form
        class="stack"
        onSubmit={(e) => {
          e.preventDefault();
          try {
            if (!cfg.onOk({ ...v, text: v.text.trim() })) return setError(strings.clock.refused);
          } catch {
            return setError(strings.form.saveFailed);
          }
          onClose();
        }}
      >
        {cfg.date && (
          <label class="f">
            {cfg.date.label}
            <input type="date" required min={MIN_DATE} max={MAX_DATE} value={v.date} onInput={set("date")} />
          </label>
        )}
        {cfg.text && (
          <label class="f">
            {cfg.text.label}
            {cfg.text.short
              ? <input type="text" maxLength={cfg.text.short} required={cfg.text.required} data-autofocus={focusText || undefined} autoComplete="off" value={v.text} onInput={set("text")} />
              : <textarea rows={2} maxLength={400} required={cfg.text.required} data-autofocus={focusText || undefined} value={v.text} onInput={set("text")} />}
          </label>
        )}
        {cfg.date2 && (
          <label class="f">
            {cfg.date2.label}
            <input type="date" min={MIN_DATE} max={MAX_DATE} value={v.date2} onInput={set("date2")} />
          </label>
        )}
        {error && <p key={tries} class="form-error" role="alert">{error}</p>}
        <div class="row end">
          <button type="button" class="btn" onClick={onClose}>{strings.dialog.cancel}</button>
          <button type="submit" class="btn primary" data-autofocus={!focusText || undefined}>{cfg.okLabel}</button>
        </div>
      </form>
    </Dialog>
  );
}
