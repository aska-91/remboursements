import { useState } from "preact/hooks";
import { AUTO_LOCK_CHOICES, DEFAULT_AUTO_LOCK, codeProblem, createLock, readLock, removeLock, verifyCode, writeLock } from "../../lock/lock";
import { Dialog } from "../components/Dialog";
import { strings } from "../strings";

interface Props {
  mode: "set" | "change" | "remove";
  onClose: () => void;
  /** The lock was set, changed or removed. */
  onDone: (what: "set" | "changed" | "removed") => void;
}

export function LockDialog({ mode, onClose, onDone }: Props) {
  const L = strings.lock;
  const current = readLock();
  const [old, setOld] = useState("");
  const [code, setCode] = useState("");
  const [again, setAgain] = useState("");
  const [minutes, setMinutes] = useState(current?.autoLockMinutes ?? DEFAULT_AUTO_LOCK);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const needOld = mode !== "set";
  const needNew = mode !== "remove";

  const submit = async (e: Event) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      if (needOld && !(current && (await verifyCode(current, old)))) return setError(L.wrongCurrent);
      if (mode === "remove") {
        removeLock();
        onClose();
        return onDone("removed");
      }
      const problem = codeProblem(code);
      if (problem) return setError(problem === "short" ? L.tooShort : L.tooLong);
      if (code !== again) return setError(L.mismatch);
      if (!writeLock(await createLock(code, minutes))) return setError(L.cannotSave);
      onClose();
      onDone(mode === "set" ? "set" : "changed");
    } finally {
      setBusy(false);
    }
  };

  const field = (label: string, value: string, set: (v: string) => void, autofocus = false) => (
    <label class="f">
      <span>{label}</span>
      <input type="password" autocomplete="off" value={value} data-autofocus={autofocus ? "" : undefined} onInput={(e) => { set((e.target as HTMLInputElement).value); setError(""); }} />
    </label>
  );

  return (
    <Dialog title={L.dialogTitle[mode]} onClose={onClose}>
      <form class="lock-form" onSubmit={submit}>
        {mode === "set" && <p class="hint">{L.honest}</p>}
        {needOld && field(L.currentCode, old, setOld, true)}
        {needNew && (
          <>
            {field(L.newCode, code, setCode, !needOld)}
            {field(L.repeatCode, again, setAgain)}
            <label class="f">
              <span>{L.autoLock}</span>
              <select value={String(minutes)} onChange={(e) => setMinutes(Number((e.target as HTMLSelectElement).value))}>
                {AUTO_LOCK_CHOICES.map((m) => <option key={m} value={String(m)}>{L.autoLockChoice(m)}</option>)}
              </select>
            </label>
            <p class="hint">{L.codeHint}</p>
          </>
        )}
        {error && <p class="banner bad" role="alert">{error}</p>}
        <div class="row end">
          <button type="button" class="btn" onClick={onClose}>{strings.dialog.cancel}</button>
          <button type="submit" class={`btn primary${mode === "remove" ? " danger-fill" : ""}`} disabled={busy}>{L.ok[mode]}</button>
        </div>
      </form>
    </Dialog>
  );
}
