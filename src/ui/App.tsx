import { useCallback, useEffect, useMemo, useState } from "preact/hooks";
import * as A from "../domain/actions";
import { openStorage, type OpenedStorage } from "../storage/startup";
import { NewerDatabaseError } from "../storage/indexedDb";
import { formInProgress } from "./dirty";
import { ClockRefused } from "./clockRefused";
import { bringIntoView } from "./focusNext";
import { leaveNotice, takeNotice } from "./notice";
import { isDemo, leaveDemo, startDemo } from "../demo/mode";
import { makeClaimActions, type DialogSpec } from "./claimActions";
import { BackupMenu } from "./BackupMenu";
import { ClaimList } from "./ClaimList";
import { HistoryView } from "./HistoryView";
import { BudgetAlerts, BudgetsView, budgetName } from "./BudgetsView";
import { BudgetDialog } from "./dialogs/BudgetDialog";
import { RecurringView } from "./RecurringView";
import { LiveView } from "./LiveView";
import { quickClaim, type LiveScope, type QuickInput } from "../domain/live";
import { formatMoney } from "../domain/money";
import { formatDate, today as todayNow } from "../domain/dates";
import { RecurringDialog } from "./dialogs/RecurringDialog";
import { deleteRecurring, dueOccurrences, generateDue, saveRecurring, setRecurringPaused, type RecurringInput } from "../domain/recurring";
import type { Recurring } from "../domain/types";
import { deleteBudget, saveBudget, type BudgetInput } from "../domain/budget";
import { projectChoices } from "../domain/report";
import type { Budget, Doc } from "../domain/types";
import { Sources, Tiles, ToDo, YearTotals } from "./Overview";
import { ActionDialog } from "./dialogs/ActionDialog";
import { ClaimForm } from "./dialogs/ClaimForm";
import { ConfirmDialog } from "./dialogs/ConfirmDialog";
import { FileDialog } from "./dialogs/FileDialog";
import { ReceiptDialog } from "./dialogs/ReceiptDialog";
import { Toast, useToast } from "./components/Toast";
import { flushSaves, useAppData } from "./useAppData";
import { useAutoSave } from "./useAutoSave";
import { useBackupReminder } from "./useBackupReminder";
import { useReminders } from "./useReminders";
import { useUpdate } from "./update";
import { InsightsView } from "./InsightsView";
import { GuideDialog, type GuideTarget } from "./dialogs/GuideDialog";
import type { InsightScope } from "../domain/insights";
import { LockScreen } from "./LockScreen";
import { LockDialog } from "./dialogs/LockDialog";
import { useLock } from "./useLock";
import { readLock } from "../lock/lock";
import { exportFullBackup } from "./exportBackup";
import { applyLang, getLang, LANGS, strings, type Lang } from "./strings";

export function App() {
  const [opened, setOpened] = useState<OpenedStorage | null>(null);
  // Behind a code, nothing is read from the device until it is typed. The demo is never locked.
  const [failed, setFailed] = useState<"" | "newer" | "error">("");
  const [blocked, setBlocked] = useState(false);
  const [superseded, setSuperseded] = useState<{ letGo: () => void } | null>(null);
  const [unlocked, setUnlocked] = useState(() => isDemo() || !readLock());
  useEffect(() => {
    if (!unlocked) return;
    void openStorage({ demo: isDemo(), onBlocked: () => setBlocked(true), onSuperseded: (letGo) => setSuperseded({ letGo }) })
      .then(setOpened, (e: unknown) => setFailed(e instanceof NewerDatabaseError ? "newer" : "error"));
  }, [unlocked]);
  if (!unlocked) return <LockScreen onUnlock={() => setUnlocked(true)} />;
  if (failed) {
    return (
      <main class="wrap">
        <p role="alert">{failed === "newer" ? strings.startNewer : strings.startFailed}</p>
        <button type="button" class="btn" onClick={() => location.reload()}>{failed === "newer" ? strings.startReload : strings.startRetry}</button>
      </main>
    );
  }
  if (!opened) return <main class="wrap"><p role={blocked ? "alert" : undefined}>{blocked ? strings.startBlocked : strings.loading}</p></main>;
  return <Main opened={opened} letGo={superseded?.letGo} />;
}

/**
 * A newer version of the app, in another window, waits for this one to close the database. What is being typed is not
 * thrown away: the other window says it is waiting, and this one reloads once the form is saved or closed.
 */
function useStepAside(opened: OpenedStorage, letGo: (() => void) | undefined) {
  useEffect(() => {
    if (!letGo) return;
    let leaving = false;
    const check = async () => {
      if (leaving || formInProgress()) return;
      leaving = true;
      await flushSaves();
      await opened.mirror?.flush().catch(() => false);
      if (formInProgress()) return void (leaving = false); // something was typed while the last changes were being written
      letGo();
      leaveNotice("updated");
      window.location.reload();
    };
    void check();
    const timer = setInterval(() => void check(), 300);
    return () => clearInterval(timer);
  }, [letGo]);
}

/** False when the expense, line, budget or model a dialog is about no longer exists. */
function stillThere(d: DialogSpec, doc: Doc): boolean {
  const claim = (id?: string) => (id ? doc.claims.find((c) => c.id === id) : undefined);
  switch (d.kind) {
    case "action": return !!claim(d.claimId);
    case "confirm": return !d.claimId || !!claim(d.claimId);
    case "receipt": return !!claim(d.claimId)?.items.some((i) => i.id === d.itemId);
    case "file": return !!claim(d.claimId)?.attachments?.some((f) => f.id === d.fileId);
    case "form": return (!d.claimId || !!claim(d.claimId)) && (!d.copyOfId || !!claim(d.copyOfId));
    case "budget": return !d.budgetId || !!doc.budgets?.some((b) => b.id === d.budgetId);
    case "recurring": return !d.recurringId || !!doc.recurring?.some((r) => r.id === d.recurringId);
    default: return true;
  }
}

function Main({ opened, letGo }: { opened: OpenedStorage; letGo?: () => void }) {
  useStepAside(opened, letGo);
  const [notice, setNotice] = useState(takeNotice);
  const update = useUpdate();
  const [toastMsg, toast] = useToast();
  const data = useAppData(opened, () => toast(strings.clock.refused));
  const [lang, setLangState] = useState<Lang>(getLang());
  const changeLang = (l: Lang) => {
    applyLang(l);
    setLangState(l);
  };
  useEffect(() => {
    if (!opened.demo) return;
    document.documentElement.dataset.demo = "";
    document.title = `${strings.demo.titlePrefix} · ${strings.appName}`;
  }, [opened.demo, lang]);
  const [dialog, showDialog] = useState<DialogSpec | null>(null);
  // Said before anything is typed, not when it is too late.
  const setDialog = (d: DialogSpec | null) => {
    if (d && d.kind !== "guide" && d.kind !== "lock" && d.kind !== "file" && !(d.kind === "confirm" && d.anyClock) && data.clockWrong()) return toast(strings.clock.refused);
    showDialog(d);
  };
  const [view, setView] = useState<"tracking" | "live" | "insights" | "history" | "budgets" | "recurring">("tracking");
  const autosave = useAutoSave(data, opened.mirror, toast);
  const backup = useBackupReminder(data.doc, { autosaveActive: autosave.status.state === "active" || !autosave.ready, demo: !!opened.demo, today: data.today });
  const reminders = useReminders(data.doc, { demo: !!opened.demo, today: data.today });
  const lock = useLock(opened);
  // Made again only when they would do or say something else, so that the cards are not all drawn again at each change.
  const actions = useMemo(() => makeClaimActions(data, setDialog, toast), [data.updateClaim, data.updateDoc, data.today, lang]);
  const addExpense = useCallback(() => setDialog({ kind: "form" }), []);
  const seeDemo = useCallback(() => void startDemo().then((ok) => { if (!ok) toast(strings.demo.unavailable); }), []);
  const sayCleared = useCallback(() => toast(strings.toast.addedCleared), []);
  const close = () => setDialog(null);
  // What the open dialog is about was deleted in another window: say why the form goes away.
  const gone = !!dialog && !stillThere(dialog, data.doc);
  useEffect(() => {
    if (!gone) return;
    setDialog(null);
    toast(strings.toast.gone);
  }, [gone]);
  const [liveScope, setLiveScope] = useState<LiveScope>("groceries");
  const [insightScope, setInsightScope] = useState<InsightScope>("all");
  const [insightMonths, setInsightMonths] = useState(12);
  const addQuick = (q: QuickInput) => {
    // The date is read now, not when the screen was drawn: an entry just after midnight is dated today.
    const input = { ...q, date: todayNow() };
    quickClaim(input, 0); // checked first, so that a refusal reaches the form
    if (!data.updateDoc((d, now) => ({ ...d, claims: [quickClaim(input, now), ...d.claims] }))) throw new ClockRefused();
    toast(strings.live.quickAdded(formatMoney(q.amount), strings.groups[q.group]));
  };
  const budgets = data.doc.budgets ?? [];
  const recurring = data.doc.recurring ?? [];
  // Recurring expenses are recorded when they fall due: at start-up, when a model changes and when the day changes.
  useEffect(() => {
    if (data.clock || data.clockWrongNow()) return; // with a wrong date, years of expenses could be created
    // The date of this very moment, here and below: the one on the screen may be older than a correction of the clock.
    const due = dueOccurrences(data.doc, todayNow());
    if (!due.length || !data.updateDoc((d, now) => generateDue(d, todayNow(), now))) return;
    toast(strings.recurring.createdToast(due.length));
  }, [data.today, data.clock, data.doc.recurring, data.doc.claims.length, opened.demo]);
  const saveRecurringInput = (input: RecurringInput) => {
    // Checked first, so that a refusal reaches the dialog instead of being lost inside the save.
    saveRecurring(data.doc, input, todayNow(), 0);
    if (!data.updateDoc((d, now) => saveRecurring(d, input, todayNow(), now))) throw new ClockRefused();
    toast(strings.recurring.saved);
  };
  const askDeleteRecurring = (r: Recurring) =>
    setDialog({
      kind: "confirm",
      cfg: {
        title: strings.recurring.deleteTitle,
        message: strings.recurring.deleteMessage(r.label),
        okLabel: strings.recurring.remove,
        danger: true,
        onOk: () => {
          if (data.updateDoc((d, now) => deleteRecurring(d, r.id, now))) toast(strings.recurring.deleted);
        },
      },
    });
  const saveBudgetInput = (input: BudgetInput) => {
    // Checked first, so that a refusal (another budget covers that campaign) reaches the dialog instead of being lost inside the save.
    saveBudget(data.doc, input, 0);
    if (!data.updateDoc((d, now) => saveBudget(d, input, now))) throw new ClockRefused();
    toast(strings.budgets.saved);
  };
  // The new version reloads the page: what is typed in the quick entry would be lost, so this is asked first.
  const switchVersion = () => {
    if (!update) return;
    if (!formInProgress()) return void update();
    const U = strings.update;
    showDialog({ kind: "confirm", anyClock: true, cfg: { title: U.typedTitle, message: U.typedMessage, okLabel: U.typedOk, danger: true, onOk: () => void update(true) } });
  };
  const askTrustClock = () =>
    showDialog({ kind: "confirm", anyClock: true, cfg: { title: strings.clock.trustTitle, message: strings.clock.trustMessage(formatDate(todayNow()), dueOccurrences(data.doc, todayNow()).length), okLabel: strings.clock.trustOk, onOk: data.trustClock } });
  const askDeleteBudget = (b: Budget) =>
    setDialog({
      kind: "confirm",
      cfg: {
        title: strings.budgets.deleteTitle,
        message: strings.budgets.deleteMessage(budgetName(b)),
        okLabel: strings.budgets.remove,
        danger: true,
        onOk: () => {
          if (data.updateDoc((d, now) => deleteBudget(d, b.id, now))) toast(strings.budgets.deleted);
        },
      },
    });

  return (
    <>
      <div class="wrap">
        <header class="app-header no-print">
          <div>
            <h1>{strings.appName}</h1>
            <p class="sub">{strings.tagline}</p>
          </div>
          <div class="row">
            <label class="lang">
              <span class="sr-only">{strings.languageLabel}</span>
              <select value={lang} aria-label={strings.languageLabel} onChange={(e) => changeLang((e.target as HTMLSelectElement).value as Lang)}>
                {LANGS.map((l) => <option key={l} value={l} lang={l}>{l === "en" ? "English" : "Français"}</option>)}
              </select>
            </label>
            <button type="button" class="btn" onClick={() => setDialog({ kind: "guide" })}>{strings.guide.button}</button>
            <BackupMenu backup={backup} reminders={reminders} demo={!!opened.demo} data={data} toast={toast} confirm={(cfg, anyClock) => setDialog({ kind: "confirm", cfg, anyClock })} autosave={autosave} lock={lock} openLock={(mode) => setDialog({ kind: "lock", mode })} />
            {lock.config && <button type="button" class="btn" onClick={() => void lock.lockNow()}>{strings.lock.lockNow}</button>}
            <button type="button" class="btn primary" onClick={() => setDialog({ kind: "form" })}>{strings.newExpense}</button>
          </div>
        </header>
        <nav class="views no-print" aria-label={strings.views.label}>
          {(["tracking", "live", "insights", "history", "budgets", "recurring"] as const).map((v) => (
            <button key={v} type="button" class="view-tab" aria-current={view === v ? "page" : undefined} onClick={() => setView(v)}>
              {strings.views[v]}
            </button>
          ))}
        </nav>
        {opened.demo && (
          <div class="banner demo" role="status">
            <span>{strings.demo.banner}</span>
            <button type="button" class="btn small primary" onClick={() => void leaveDemo()}>{strings.demo.leave}</button>
          </div>
        )}
        {update && !letGo && (
          <div class="banner no-print" role="status">
            <span>{strings.update.ready}</span>
            <button type="button" class="btn small" onClick={switchVersion}>{strings.update.reload}</button>
          </div>
        )}
        {letGo && <p class="banner warn" role="alert">{strings.superseded}</p>}
        {notice && (
          <div class="banner warn no-print" role="status">
            <span>{strings.notice[notice]}</span>
            <button type="button" class="btn small" onClick={() => setNotice(null)}>{strings.notice.close}</button>
          </div>
        )}
        {data.clock && (
          <div class="banner bad no-print" role="alert">
            <span>{strings.clock[data.clock](formatDate(data.today))} {strings.clock.fix}</span>
            {data.canTrustClock && <button type="button" class="btn small" onClick={askTrustClock}>{strings.clock.trust}</button>}
          </div>
        )}
        {!data.persistent && <p class="banner bad" role="alert">{strings.storageNotPersistent}</p>}
        {data.saveError && <p class="banner bad" role="alert">{strings.saveFailed}</p>}
        {autosave.status.state === "paused" && (
          <div class="banner warn" role="alert">
            <span>{strings.autosave.paused(autosave.status.fileName)}</span>
            <button type="button" class="btn small" onClick={() => void autosave.resume()}>{strings.autosave.resume}</button>
          </div>
        )}
        {autosave.status.state === "error" && (
          <div class="banner bad" role="alert">
            <span>{autosave.status.newer ? strings.autosave.newer(autosave.status.fileName) : strings.autosave.error(autosave.status.fileName)}</span>
            <button type="button" class="btn small" onClick={() => void autosave.choose("existing")}>{strings.autosave.chooseAgain}</button>
          </div>
        )}
        {backup.reminder && (
          <div class="banner warn no-print" role="status">
            <span>{backup.reminder.kind === "never" ? strings.reminder.never(backup.reminder.days) : strings.reminder.old(backup.reminder.days)}</span>
            <span class="row">
              <button type="button" class="btn small primary" onClick={() => { const now = data.atThisMoment(); exportFullBackup(now, !!opened.demo); backup.backedUp(); toast(now.doc.claims.some((c) => c.attachments?.length) ? strings.backup.exportedWithout : strings.backup.exported); }}>{strings.reminder.exportNow}</button>
              <button type="button" class="btn small" onClick={backup.snooze}>{strings.reminder.later}</button>
            </span>
          </div>
        )}
        {data.migrated > 0 && <p class="banner" role="status">{strings.migrated(data.migrated)}</p>}
        {/* Phone: overview above the list. Desktop: overview in a side column. */}
        {view === "insights" ? (
          <InsightsView claims={data.doc.claims} today={data.today} scope={insightScope} onScope={setInsightScope} months={insightMonths} onMonths={setInsightMonths} />
        ) : view === "live" ? (
          <LiveView claims={data.doc.claims} budgets={budgets} today={data.today} scope={liveScope} onScope={setLiveScope} onAdd={addQuick} onSeeBudgets={() => setView("budgets")} />
        ) : view === "recurring" ? (
          <RecurringView recurring={recurring} claims={data.doc.claims} today={data.today} onAdd={() => setDialog({ kind: "recurring" })} onEdit={(r) => setDialog({ kind: "recurring", recurringId: r.id })}
            onPause={(r) => data.updateDoc((d, now) => setRecurringPaused(d, r.id, !r.paused, todayNow(), now))} onDelete={askDeleteRecurring} />
        ) : view === "budgets" ? (
          <BudgetsView claims={data.doc.claims} budgets={budgets} today={data.today} onAdd={() => setDialog({ kind: "budget" })} onEdit={(b) => setDialog({ kind: "budget", budgetId: b.id })} onDelete={askDeleteBudget} />
        ) : view === "history" ? (
          <main class="main">
            <HistoryView lang={lang} claims={data.doc.claims} today={data.today} toast={toast} />
          </main>
        ) : (
          <div class="layout">
            <aside class="side no-print">
              <Tiles lang={lang} claims={data.doc.claims} today={data.today} />
              <ToDo claims={data.doc.claims} today={data.today} actions={actions} />
              <BudgetAlerts claims={data.doc.claims} budgets={budgets} today={data.today} onSeeAll={() => setView("budgets")} />
              <Sources lang={lang} claims={data.doc.claims} today={data.today} />
              <YearTotals lang={lang} claims={data.doc.claims} today={data.today} />
            </aside>
            <main class="main">
              <ClaimList lang={lang} claims={data.doc.claims} today={data.today} actions={actions} onAdd={addExpense} onDemo={opened.demo ? undefined : seeDemo} onFiltersCleared={sayCleared} />
            </main>
          </div>
        )}
      </div>

      {dialog?.kind === "action" && <ActionDialog cfg={dialog.cfg} onClose={close} />}
      {dialog?.kind === "confirm" && <ConfirmDialog cfg={dialog.cfg} onClose={close} />}
      {dialog?.kind === "budget" && (!dialog.budgetId || budgets.some((x) => x.id === dialog.budgetId)) && (
        <BudgetDialog
          budget={dialog.budgetId ? budgets.find((x) => x.id === dialog.budgetId) : undefined}
          projects={projectChoices(data.doc.claims).filter((c) => c.key).map((c) => c.label)}
          onSave={saveBudgetInput}
          onClose={close}
        />
      )}
      {dialog?.kind === "recurring" && (!dialog.recurringId || recurring.some((x) => x.id === dialog.recurringId)) && (
        <RecurringDialog recurring={dialog.recurringId ? recurring.find((x) => x.id === dialog.recurringId) : undefined} today={data.today} onSave={saveRecurringInput} preview={(input) => data.clockWrongNow() ? 0 : dueOccurrences(saveRecurring(data.doc, input, todayNow(), 0), todayNow()).length} onClose={close} />
      )}
      {dialog?.kind === "receipt" && (() => {
        const c = data.doc.claims.find((x) => x.id === dialog.claimId);
        const i = c?.items.find((x) => x.id === dialog.itemId);
        if (!c || !i) return null;
        return (
          <ReceiptDialog claim={c} item={i} today={data.today} onClose={close}
            onOk={(amount, date, writeOff) => {
              if (!data.updateClaim(c.id, (x, now) => A.recordReceipt(x, i.id, amount, date, writeOff, now))) return false;
              toast(strings.toast.received);
              return true;
            }} />
        );
      })()}
      {dialog?.kind === "file" && (() => {
        const f = data.doc.claims.find((x) => x.id === dialog.claimId)?.attachments?.find((x) => x.id === dialog.fileId);
        return f ? <FileDialog key={f.id} file={f} files={data.files} onClose={close} /> : null;
      })()}
      {dialog?.kind === "form" && (() => {
        const editing = dialog.claimId ? data.doc.claims.find((x) => x.id === dialog.claimId) : undefined;
        const copy = dialog.copyOfId ? data.doc.claims.find((x) => x.id === dialog.copyOfId) : undefined;
        if ((dialog.claimId && !editing) || (dialog.copyOfId && !copy)) return null;
        return (
          <ClaimForm claim={editing} copyOf={copy} claims={data.doc.claims} today={data.today} onClose={close}
            onSave={(input) => {
              // New expenses go first, as in the prototype. Refused: the form stays open.
              let id = editing?.id ?? "";
              const done = editing
                ? data.updateClaim(id, (x, now) => A.editClaim(x, input, now))
                : data.updateDoc((d, now) => {
                  const made = A.createClaim(input, now);
                  id = made.id;
                  return { ...d, claims: [made, ...d.claims] };
                });
              if (!done) throw new ClockRefused();
              if (view === "tracking") bringIntoView(id, !editing);
              toast(editing ? strings.toast.edited : strings.toast.added);
            }} />
        );
      })()}
      {dialog?.kind === "guide" && (
        <GuideDialog demo={!!opened.demo} onClose={close}
          onGo={(t: GuideTarget) => { close(); if (t === "new") setDialog({ kind: "form" }); else setView(t); }}
          onDemo={() => { close(); void startDemo().then((ok) => { if (!ok) toast(strings.demo.unavailable); }); }}
          onLeaveDemo={() => void leaveDemo()} />
      )}
      {dialog?.kind === "lock" && <LockDialog mode={dialog.mode} onClose={close} onDone={(what) => { lock.refresh(); toast(strings.lock.done[what]); }} />}
      <Toast msg={toastMsg} />
    </>
  );
}
