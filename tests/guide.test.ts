import { afterEach, describe, expect, it } from "vitest";
import { applyLang, strings } from "../src/ui/strings";

afterEach(() => applyLang("en", false));

/** The names of buttons, views and fields the guide sends the reader to, as the interface writes them (without a final note in brackets). */
const labels = (): Record<string, string[]> => {
  const s = strings;
  return {
    start: [s.newExpense, ...Object.values(s.groups), s.actions.duplicate],
    families: [s.budgets.project, s.history.beneficiary],
    refunds: [s.actions.markReceived, s.actions.topUp, s.actions.chase, s.actions.writeOff, s.actions.refused, s.actions.addNote, s.actions.undo, s.actions.reopen,
      s.actions.delete, s.actions.cancelClaim, s.actions.archive, s.actions.unarchive,
      s.status.pending, s.status.partial, s.status.late, s.status.gap, s.status.received, s.status.refused],
    returns: [s.form.returnBy, s.actions.markReturned],
    documents: [s.docs.title, s.docs.other, s.docs.formAdd, s.docs.attach, s.docs.takePhoto, s.backup.menu, s.backup.withFiles("").replace(/ \([^)]*\)$/, ""), s.backup.exportJson, s.erase.menu],
    todo: [s.overview.toDo, s.views.tracking, s.yearly.title, ...Object.values(s.filters)],
    live: [s.live.quickTitle, s.live.quickAdd],
    insights: [s.insights.highlights],
    history: [s.history.print, s.history.exportCsv, s.views.tracking, s.yearly.title],
    budgets: [s.budgets.project, s.views.budgets],
    reminders: [s.backup.menu, s.reminders.menu, s.reminders.notify, s.reminders.calendar],
    backup: [s.backup.menu, s.backup.exportJson, s.backup.importJson, s.autosave.choose, s.backup.exportCsv, s.backup.exportList],
    privacy: [s.lock.menu, s.backup.menu, s.lock.set, s.lock.lockNow, s.erase.menu, s.lock.forgot, s.update.reload, s.update.check],
    demo: [s.backup.menu, s.demo.try, s.demo.leave],
  };
};
const bare = (t: string) => t.replace(/ \([^)]*\)$/, "").replace(/\s+/g, " ");

describe.each(["en", "fr"] as const)("guide (%s)", (lang) => {
  it("names every button, view and field as the interface does", () => {
    applyLang(lang, false);
    const missing: string[] = [];
    for (const [id, names] of Object.entries(labels())) {
      const s = strings.guide.sections.find((x) => x.id === id)!;
      const text = [s.title, s.lead, ...s.points].join(" ").replace(/\s+/g, " ");
      for (const name of names) if (!text.includes(bare(name))) missing.push(`${id}: ${name}`);
    }
    expect(missing).toEqual([]);
    expect(strings.guide.tryDemo).toBe(strings.demo.try);
    expect(strings.guide.leaveDemo).toBe(strings.demo.leave);
  });
});
