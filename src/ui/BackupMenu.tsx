import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { buildCsv } from "../export/csv";
import { backupExportedAt, backupOddDates, isDemoBackup, parseBackup } from "../export/json";
import { MAX_IMPORT_BYTES, MAX_BACKUP_FILES, restoreFiles, splitFiles, splitInParts, weightInBackup } from "../export/attachments";
import { attachmentIds, filesTotal } from "../domain/documents";
import { spaceLeft } from "./attachFiles";
import type { FilesHere } from "./useFilesHere";
import { noteAdding } from "./notice";
import { exportWithFiles, exportWithoutFiles, weightOf } from "./exportBackup";
import { whileSaving } from "./useAppData";
import type { BackupReminder } from "./useBackupReminder";
import type { Reminders } from "./useReminders";
import { buildCalendar, datedReminders } from "../domain/reminders";
import { formatDate, today, toYmd } from "../domain/dates";
import { holdsAll, importBackup, type ImportResult } from "../domain/data";
import type { AppData } from "./useAppData";
import type { ConfirmConfig } from "./dialogs/ConfirmDialog";
import { checkNote, refusal, type AutoSave } from "./useAutoSave";
import { download } from "./download";
import { startDemo, leaveDemo } from "../demo/mode";
import type { LockState } from "./useLock";
import { ALL_FILTER, buildReport } from "../domain/report";
import { buildReportCsv } from "../export/reportCsv";
import { removeLock } from "../lock/lock";
import { leaveNotice } from "./notice";
import { forgetLang, strings } from "./strings";
import { checkForUpdate, type CheckResult } from "./update";
import { BUILD_ID, builtOn } from "./version";


interface Props {
  data: AppData;
  toast: (msg: string) => void;
  /** `anyClock`: see DialogSpec. */
  confirm: (cfg: ConfirmConfig, anyClock?: boolean) => void;
  autosave: AutoSave;
  backup: BackupReminder;
  reminders: Reminders;
  demo: boolean;
  lock: LockState;
  files: FilesHere;
  openLock: (mode: "set" | "change" | "remove") => void;
}

async function storageKept(): Promise<boolean | undefined> {
  try {
    return await navigator.storage?.persisted?.();
  } catch {
    return undefined;
  }
}

/** Which version is installed, and a way to look for a newer one without waiting. The answer stays in the menu. */
function Version() {
  const U = strings.update;
  const [state, setState] = useState<CheckResult | "checking" | "">("");
  const check = async () => {
    if (state === "checking") return;
    setState("checking");
    setState(await checkForUpdate());
  };
  return (
    <div class="menu-section" role="group" aria-label={U.menu}>
      <p class="hint" id="version">{U.version(builtOn(), BUILD_ID)}</p>
      <button type="button" onClick={() => void check()}>{U.check}</button>
      <p class="hint" id="update-result" role="status">{state === "checking" ? U.checking : state && U.result[state]}</p>
    </div>
  );
}

export function BackupMenu({ data, toast, confirm, autosave, backup, reminders, demo, lock, files, openLock }: Props) {
  const [withLabels, setWithLabels] = useState(false);
  // Proposed each time: without them, nothing else protects the files.
  const [withFiles, setWithFiles] = useState(true);
  const parts = useMemo(() => splitInParts(files.list), [files.list]);
  const filesWeight = strings.docs.size(weightInBackup(weightOf(files.list)));
  /** Did the browser promise to keep the data (asked at start-up, see openStorage)? undefined: it does not say. */
  const [kept, setKept] = useState<boolean | undefined>();
  const menu = useRef<HTMLDetailsElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const close = () => { if (menu.current) menu.current.open = false; };

  // Close the menu on an outside click or Escape.
  useEffect(() => {
    // A download is a click the app makes itself, outside the menu: the other parts of a backup are still to be exported.
    const onClick = (e: MouseEvent) => { if (e.isTrusted && menu.current?.open && !menu.current.contains(e.target as Node)) close(); };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && menu.current?.open) { close(); menu.current.querySelector("summary")?.focus(); }
    };
    document.addEventListener("click", onClick);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("click", onClick); document.removeEventListener("keydown", onKey); };
  }, []);

  const askErase = () => {
    const attached = filesTotal(data.peek().claims).count;
    close();
    const n = data.doc.claims.length;
    const k = data.doc.budgets?.length ?? 0;
    const r = data.doc.recurring?.length ?? 0;
    if (!n && !k && !r) return toast(strings.erase.nothing);
    const file = autosave.status.state === "off" ? "" : autosave.status.fileName;
    confirm({
      title: strings.erase.title,
      message: (n ? strings.erase.message(n) + (k || r ? strings.erase.extrasNote(k, r) : "") : strings.erase.onlyExtras(k, r)) + (attached ? strings.erase.filesNote(attached) : "") + strings.erase.settingsNote(!!lock.config) + (file ? (autosave.status.state === "active" ? strings.erase.messageAutosave(file) : strings.erase.messageAutosaveStale(file)) : ""),
      okLabel: strings.erase.ok,
      danger: true,
      onOk: async () => {
        // Stop the automatic copy first, so that the file keeps the last data instead of being emptied too. A file that
        // cannot be stopped does not prevent the erasure (which also forgets the file): it is said after the reload.
        const stopped = file ? await autosave.stop().catch(() => false) : true;
        try {
          await data.erase(() => {
            backup.forget();
            reminders.forget();
            removeLock();
            forgetLang();
            noteAdding(null);
            if (!stopped) leaveNotice("eraseFile");
          });
        } catch {
          toast(strings.erase.failed);
        }
      },
    }, true);
  };

  const exportCalendar = () => {
    const { doc, today } = data.atThisMoment();
    const items = datedReminders(doc.claims, today);
    if (!items.length) { toast(strings.reminders.calendarNone); return; }
    close();
    download(strings.reminders.calendarFile(today), buildCalendar(items, { withLabels, titles: strings.reminders.titles, joiner: strings.reminders.joiner, name: strings.reminders.calendarName, alarmDaysBefore: 1 }, Date.now()), "text/calendar");
    toast(strings.reminders.calendarDone(items.length));
  };
  const toggleNotify = async (on: boolean) => {
    const p = await reminders.setEnabled(on);
    if (!on) return;
    toast(p === "granted" ? strings.reminders.notifyOn : p === "unsupported" ? strings.reminders.unsupported : p === "denied" ? strings.reminders.denied : strings.reminders.notAnswered);
  };

  const exportCsv = () => {
    close();
    const { doc, today } = data.atThisMoment();
    download(strings.backup.csvFile(today), buildCsv(doc.claims, today), "text/csv;charset=utf-8");
    toast(strings.backup.exported);
  };
  /** One dated row per expense, with the chosen names: the list to match against the bank statement. */
  const exportList = () => {
    close();
    const { doc, today } = data.atThisMoment();
    const report = buildReport(doc.claims, ALL_FILTER, today, false);
    download(strings.backup.listFile(today), buildReportCsv(report, today), "text/csv;charset=utf-8");
    toast(strings.backup.exported);
  };
  const ctx = { data, demo, backup, toast };
  const exportJson = async () => {
    close();
    if (!withFiles || !files.list.length || parts.length > 1) return exportWithoutFiles(ctx);
    const at = Date.now();
    if (await exportWithFiles(ctx)) backup.filesBackedUp(at);
  };
  /** The parts already exported, as long as the files stay the same. */
  const done = useRef({ key: "", at: 0, k: new Set<number>() });
  const exportPart = async (k: number) => {
    const key = JSON.stringify(parts);
    if (done.current.key !== key) done.current = { key, at: Date.now(), k: new Set() };
    const mine = done.current;
    if (!(await exportWithFiles(ctx, { k: k + 1, n: parts.length, ids: parts[k]! }))) return;
    mine.k.add(k);
    if (mine.k.size === parts.length) backup.filesBackedUp(mine.at);
  };
  const onFile = async () => {
    const f = file.current?.files?.[0];
    if (!f) return;
    if (f.size > MAX_IMPORT_BYTES) {
      file.current!.value = "";
      return toast(strings.backup.fileTooLarge);
    }
    try {
      // The attached files are set apart: what follows reads the text several times.
      const { text, files: blobs } = splitFiles(await f.text());
      const n = parseBackup(text, today()).claims.length; // refuses what is not a backup, with its own message
      // A file exported from the demo holds sample data: never mix it into the user's own data.
      if (!demo && isDemoBackup(text)) return toast(strings.backup.demoFile);
      // And the other way round: the demo is not locked, wiped or protected like the real data, so nothing real goes into it.
      if (demo && !isDemoBackup(text)) return toast(strings.backup.realFileInDemo);
      // Ask first, as the prototype did: the merge loses nothing but changes the data.
      confirm({
        title: strings.backup.confirmTitle,
        message: strings.backup.confirmMessage(n) + (blobs ? strings.backup.confirmFiles : ""),
        okLabel: strings.backup.confirmOk,
        onOk: async () => {
          let result: Pick<ImportResult, "added" | "updated" | "removed" | "extras" | "toCheck"> = { added: 0, updated: 0, removed: 0, extras: 0, toCheck: [] };
          let covered = false;
          const done = data.updateDoc((current, now) => {
            // Read again: the clock may have been put right while the question was on the screen.
            const incoming = parseBackup(text, today(now), now);
            // Another device's file is not a copy of what was only entered here: it must not silence the backup reminder.
            covered = holdsAll(incoming, current);
            const r = importBackup(current, incoming);
            result = r;
            return r.doc;
          });
          if (!done) return;
          const at = backupExportedAt(text);
          if (at && covered) backup.importedBackup(at);
          const said = strings.backup.imported(result.added, result.updated, result.removed, result.extras) + checkNote(result.toCheck, backupOddDates(text));
          if (!blobs) return toast(said);
          const r = await whileSaving(restoreFiles(blobs, data.peek().claims, data.files, Date.now(), spaceLeft)).catch(() => ({ added: 0, refused: 0, full: 1 }));
          files.arrived();
          // A copy of every file this device has: nothing to remind about until another one is added.
          const named = [...attachmentIds(data.peek().claims)];
          const here = await data.files.present(named).catch(() => new Set<string>());
          if (at && here.size && [...here].every((id) => Object.hasOwn(blobs, id))) backup.filesBackedUp(at);
          const more = strings.backup.restored(r.added, r.refused, r.full);
          toast(more ? `${said}.${more}` : said);
        },
      });
    } catch (e) {
      toast(refusal(e));
    } finally {
      file.current!.value = "";
    }
  };

  return (
    <details class="menu" ref={menu} onToggle={(e) => { if ((e.currentTarget as HTMLDetailsElement).open) { reminders.refresh(); void storageKept().then(setKept); } else setWithFiles(true); }}>
      <summary class="btn">{strings.backup.menu}</summary>
      <div class="menu-pop" role="group" aria-label={strings.backup.menu}>
        <button type="button" onClick={exportCsv}>{strings.backup.exportCsv}</button>
        <button type="button" onClick={exportList}>{strings.backup.exportList}</button>
        <button type="button" onClick={() => void exportJson()}>{strings.backup.exportJson}</button>
        {parts.length > 1 ? (
          <>
            <p class="hint">{strings.backup.parts(strings.docs.size(weightOf(files.list)), strings.docs.size(MAX_BACKUP_FILES), parts.length)}</p>
            {parts.map((_, k) => <button key={k} type="button" onClick={() => void exportPart(k)}>{strings.backup.part(k + 1, parts.length)}</button>)}
          </>
        ) : files.list.length > 0 && (
          <>
            <label class="chk">
              <input type="checkbox" checked={withFiles} aria-describedby="with-files-hint" onChange={(e) => setWithFiles(e.currentTarget.checked)} />
              <span>{strings.backup.withFiles(filesWeight)}</span>
            </label>
            <p class="hint" id="with-files-hint">{strings.backup.withFilesHint}</p>
          </>
        )}
        <button type="button" onClick={() => { close(); file.current?.click(); }}>{strings.backup.importJson}</button>
        <p class="hint">{strings.backup.hint}</p>
        {!demo && kept !== undefined && <p class="hint" id="kept">{kept ? strings.backup.kept : strings.backup.notKept}</p>}
        {!demo && <p class="hint" id="last-backup">{strings.reminder.lastBackup(backup.lastBackupAt ? formatDate(toYmd(backup.lastBackupAt)) : null)}</p>}
        {backup.unsavedFiles > 0 && <p class="hint" id="unsaved-files">{strings.reminder.filesLine(backup.unsavedFiles, backup.filesAt ? formatDate(toYmd(backup.filesAt)) : null)}</p>}
        {demo ? (
          <div class="menu-section">
            <button type="button" onClick={() => void leaveDemo()}>{strings.demo.leave}</button>
          </div>
        ) : (
          <>
        <div class="menu-section" aria-label={strings.autosave.title} role="group">
          <strong>{strings.autosave.title}</strong>
          {!autosave.supported ? (
            <p class="hint">{strings.autosave.unsupported}</p>
          ) : autosave.status.state === "off" ? (
            <>
              <button type="button" onClick={() => { close(); void autosave.choose("new"); }}>{strings.autosave.choose}</button>
              <button type="button" onClick={() => { close(); void autosave.choose("existing"); }}>{strings.autosave.chooseExisting}</button>
              <p class="hint">{strings.autosave.help}</p>
            </>
          ) : (
            <>
              <p class={`hint${autosave.status.state === "active" ? " autosave-state" : ""}`} role="status">
                {autosave.status.state === "active"
                  ? strings.autosave.active(autosave.status.fileName, autosave.status.lastSaved)
                  : autosave.status.state === "starting"
                    ? strings.autosave.starting(autosave.status.fileName)
                  : autosave.status.state === "paused"
                    ? strings.autosave.paused(autosave.status.fileName)
                    : autosave.status.newer ? strings.autosave.newer(autosave.status.fileName) : strings.autosave.error(autosave.status.fileName)}
              </p>
              <button type="button" onClick={() => { close(); void autosave.choose("existing"); }}>{strings.autosave.chooseAgain}</button>
              <button type="button" onClick={() => { close(); void autosave.choose("new"); }}>{strings.autosave.choose}</button>
              <button type="button" onClick={() => { close(); void autosave.stop(); }}>{strings.autosave.stop}</button>
            </>
          )}
        </div>
        <div class="menu-section" role="group" aria-label={strings.reminders.menu}>
          <strong>{strings.reminders.menu}</strong>
          {reminders.permission === "unsupported" ? (
            <p class="hint">{strings.reminders.unsupported}</p>
          ) : (
            <label class="chk">
              <input type="checkbox" checked={reminders.enabled} onChange={(e) => void toggleNotify((e.target as HTMLInputElement).checked)} />
              <span>{strings.reminders.notify}</span>
            </label>
          )}
          {reminders.permission === "denied" && <p class="hint">{strings.reminders.denied}</p>}
          <p class="hint">{strings.reminders.notifyHint}</p>
          <label class="chk">
            <input type="checkbox" checked={withLabels} onChange={(e) => setWithLabels((e.target as HTMLInputElement).checked)} />
            <span>{strings.reminders.withLabels}</span>
          </label>
          <p class="hint">{strings.reminders.withLabelsHint}</p>
          <button type="button" onClick={exportCalendar}>{strings.reminders.calendar}</button>
          <p class="hint">{strings.reminders.calendarHint}</p>
        </div>
        <div class="menu-section" role="group" aria-label={strings.lock.menu}>
          <strong>{strings.lock.menu}</strong>
          <p class="hint">{lock.config ? strings.lock.status(lock.config.autoLockMinutes) : strings.lock.off}</p>
          {lock.config && lock.config.autoLockMinutes > 0 && <p class="hint">{strings.lock.unsaved}</p>}
          {lock.config ? (
            <>
              <button type="button" onClick={() => { close(); openLock("change"); }}>{strings.lock.change}</button>
              <button type="button" onClick={() => { close(); openLock("remove"); }}>{strings.lock.remove}</button>
            </>
          ) : (
            <button type="button" onClick={() => { close(); openLock("set"); }}>{strings.lock.set}</button>
          )}
        </div>
        <div class="menu-section" role="group" aria-label={strings.demo.try}>
          <button type="button" onClick={() => { close(); void startDemo().then((ok) => { if (!ok) toast(strings.demo.unavailable); }); }}>{strings.demo.try}</button>
          <p class="hint">{strings.demo.tryHint}</p>
          <button type="button" class="danger" onClick={askErase}>{strings.erase.menu}</button>
        </div>
          </>
        )}
        <Version />
      </div>
      <input ref={file} type="file" accept=".json,application/json" hidden onChange={onFile} />
    </details>
  );
}
