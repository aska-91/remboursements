import { useEffect, useRef, useState } from "preact/hooks";
import { readAttempts, readLock, recordFailure, recordSuccess, removeLock, secondsToWait, verifyCode, type LockConfig } from "../lock/lock";
import { indexedDbStorage, openDatabase } from "../storage/indexedDb";
import { clearBackupState } from "../storage/backupState";
import { Dialog } from "./components/Dialog";
import { strings } from "./strings";

/** Last resort when the code is forgotten: erase everything on this device, then the app starts empty and unlocked. */
async function eraseEverything(): Promise<void> {
  try {
    await indexedDbStorage(await openDatabase()).erase();
  } catch {
    // no database to erase
  }
  clearBackupState();
  removeLock();
}

export function LockScreen({ onUnlock }: { onUnlock: () => void }) {
  const L = strings.lock;
  const [config] = useState<LockConfig | null>(() => readLock());
  const [code, setCode] = useState("");
  const [wrong, setWrong] = useState(false);
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(() => secondsToWait(readAttempts(), Date.now()));
  const [forgot, setForgot] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => {
    if (wait <= 0) return;
    const t = setInterval(() => setWait(secondsToWait(readAttempts(), Date.now())), 500);
    return () => clearInterval(t);
  }, [wait > 0]);

  const submit = async (e: Event) => {
    e.preventDefault();
    if (!config || busy || wait > 0 || !code) return;
    setBusy(true);
    const ok = await verifyCode(config, code);
    if (ok) {
      recordSuccess();
      onUnlock();
      return;
    }
    const a = recordFailure(Date.now());
    setWrong(true);
    setCode("");
    setWait(secondsToWait(a, Date.now()));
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
        <p id="lock-msg" class={wrong || wait > 0 ? "banner bad" : "hint"} role="alert">
          {wait > 0 ? L.wait(wait) : wrong ? L.wrong : ""}
        </p>
        <button type="submit" class="btn primary" disabled={busy || wait > 0 || !code}>{L.unlock}</button>
        <button type="button" class="btn small" onClick={() => setForgot(true)}>{L.forgot}</button>
      </form>
      {forgot && (
        <Dialog title={L.forgotTitle} onClose={() => setForgot(false)}>
          <p>{L.forgotMessage}</p>
          <div class="row end">
            <button type="button" class="btn" data-autofocus onClick={() => setForgot(false)}>{strings.dialog.cancel}</button>
            <button type="button" class="btn primary danger-fill" onClick={() => void eraseEverything().then(onUnlock)}>{L.forgotOk}</button>
          </div>
        </Dialog>
      )}
    </main>
  );
}
