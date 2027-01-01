import { useEffect, useRef, useState } from "preact/hooks";
import { readAttempts, readLock, recordFailure, recordSuccess, removeLock, secondsToWait, strengthenLock, verifyCode, type LockConfig } from "../lock/lock";
import { indexedDbStorage, openDatabase } from "../storage/indexedDb";
import { clearBackupState } from "../storage/backupState";
import { clearReminderSettings } from "../storage/reminderState";
import { noteAdding } from "./notice";
import { Dialog } from "./components/Dialog";
import { forgetLang, strings } from "./strings";

/** Last resort when the code is forgotten: erase everything on this device, then the app starts empty and unlocked. */
async function eraseEverything(): Promise<boolean> {
  try {
    await indexedDbStorage(await openDatabase()).erase();
  } catch {
    return false; // not erased: the lock stays
  }
  clearBackupState();
  clearReminderSettings();
  removeLock();
  forgetLang();
  noteAdding(null);
  return true;
}

export function LockScreen({ onUnlock }: { onUnlock: () => void }) {
  const L = strings.lock;
  const [config] = useState<LockConfig | null>(() => readLock());
  const [code, setCode] = useState("");
  const [wrong, setWrong] = useState(false);
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(() => secondsToWait(readAttempts(), Date.now()));
  const [forgot, setForgot] = useState(false);
  const [eraseFailed, setEraseFailed] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => {
    if (wait <= 0) return;
    const t = setInterval(() => setWait(secondsToWait(readAttempts(), Date.now())), 500);
    return () => clearInterval(t);
  }, [wait > 0]);

  const submit = async (e: Event) => {
    e.preventDefault();
    if (!config || busy || !code) return;
    // Other windows share the same count: read it again, and count this try before the slow check.
    const waiting = secondsToWait(readAttempts(), Date.now());
    if (waiting > 0) return setWait(waiting);
    setBusy(true);
    const counted = recordFailure(Date.now());
    const ok = await verifyCode(config, code);
    if (ok) {
      recordSuccess();
      onUnlock();
      void strengthenLock(config, code);
      return;
    }
    setWrong(true);
    setCode("");
    setWait(secondsToWait(counted, Date.now()));
    setBusy(false);
    input.current?.focus();
  };

  return (
    <main class="wrap lock-screen">
      <form class="lock-box" onSubmit={submit}>
        <h1>{strings.appName}</h1>
        <p class="sub">{L.prompt}</p>
        <label class="f">
          <span>{L.codeLabel}</span>
          <input ref={input} type="password" autocomplete="off" value={code} onInput={(e) => { setCode((e.target as HTMLInputElement).value); setWrong(false); }} aria-invalid={wrong} aria-describedby="lock-msg" />
        </label>
        {/* The countdown is shown but not announced every second; the screen reader hears the change once. */}
        <p id="lock-msg" class={wrong || wait > 0 || eraseFailed ? "banner bad" : "hint"} role="status">
          {eraseFailed ? L.eraseFailed : wait > 0 ? <span aria-hidden="true">{L.wait(wait)}</span> : wrong ? L.wrong : ""}
          {wait > 0 && <span class="sr-only">{L.waitShort}</span>}
        </p>
        <button type="submit" class="btn primary" disabled={busy || wait > 0 || !code}>{L.unlock}</button>
        <button type="button" class="btn small" onClick={() => setForgot(true)}>{L.forgot}</button>
      </form>
      {forgot && (
        <Dialog title={L.forgotTitle} onClose={() => setForgot(false)}>
          <p>{L.forgotMessage}</p>
          <div class="row end">
            <button type="button" class="btn" data-autofocus onClick={() => setForgot(false)}>{strings.dialog.cancel}</button>
            <button type="button" class="btn primary danger-fill" onClick={() => void eraseEverything().then((ok) => (ok ? onUnlock() : (setForgot(false), setEraseFailed(true))))}>{L.forgotOk}</button>
          </div>
        </Dialog>
      )}
    </main>
  );
}
