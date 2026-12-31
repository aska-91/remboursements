import { describe, expect, it } from "vitest";
import { LIST_FILTERS, labelChoices, latestByLabel, listClaims, matchesFilter, matchesSearch } from "../src/domain/list";
import { claim, item, shop, TODAY } from "./fixtures";

const done = claim({ id: "done", date: "2026-05-01", items: [item({ received: 1000 })] });
const doneNewer = claim({ id: "doneNewer", date: "2026-05-20", items: [item({ received: 1000 })] });
const late = claim({ id: "late", items: [item({ due: "2026-06-01" })] });
const pendingSoon = claim({ id: "soon", items: [item({ due: "2026-06-20" })] });
const pendingLater = claim({ id: "later", items: [item({ due: "2026-07-20" })] });
const toReturn = shop({ id: "ret" });
const refused = claim({ id: "ref", items: [item({ refused: true })] });
const archived = claim({ id: "arch", archived: true, items: [item({ received: 1000 })] });

describe("filters", () => {
  const all = [done, late, pendingSoon, toReturn, refused, archived];
  const ids = (f: Parameters<typeof matchesFilter>[1]) => all.filter((c) => matchesFilter(c, f, TODAY)).map((c) => c.id);
  it("each view", () => {
    expect(ids("in_progress")).toEqual(["late", "soon", "ret"]);
    expect(ids("to_chase")).toEqual(["late"]);
    expect(ids("done")).toEqual(["done"]);
    expect(ids("refused_cancelled")).toEqual(["ref"]);
    expect(ids("archived")).toEqual(["arch"]);
    expect(ids("all")).toHaveLength(6);
  });
});

describe("search", () => {
  it("looks in label, notes, reference, tracking and journal, case-insensitive", () => {
    const c = claim({ label: "Dr Martin", notes: "knee", ref: "FS-12", tracking: "XY99", log: [{ t: 1, text: "Chased by phone" }] });
    for (const q of ["martin", "KNEE", "fs-12", "xy99", "phone", ""]) expect(matchesSearch(c, q)).toBe(true);
    expect(matchesSearch(c, "dentist")).toBe(false);
    expect(matchesSearch(c, "pharmacy", "Pharmacy")).toBe(true);
  });
});

describe("sorting", () => {
  it("urgent first, open ones by next due date, closed ones newest first", () => {
    const r = listClaims([doneNewer, pendingLater, done, toReturn, pendingSoon, late], { filter: "all", search: "", category: "all" }, TODAY);
    expect(r.map((c) => c.id)).toEqual(["late", "ret", "soon", "later", "doneNewer", "done"]);
  });
  it("category filter", () => {
    const r = listClaims([done, toReturn], { filter: "all", search: "", category: "item_return" }, TODAY);
    expect(r.map((c) => c.id)).toEqual(["ret"]);
  });
});

describe("suggestions from earlier expenses", () => {
  const cs = [
    claim({ id: "a", label: "Dr Martin, consultation", date: "2026-01-10", amount: 3000 }),
    claim({ id: "b", label: "dr martin, Consultation ", date: "2026-05-02", amount: 3200 }),
    claim({ id: "c", label: "Pharmacy", date: "2026-03-01" }),
    claim({ id: "d", label: "Pharmacy", date: "2026-07-01", cancelled: true }),
    claim({ id: "e", label: "  ", date: "2026-08-01" }),
  ];
  it("labels: most recent first, one per description, none empty", () => {
    // The spelling of the most recent expense is the one suggested.
    expect(labelChoices(cs)).toEqual(["dr martin, Consultation", "Pharmacy"]);
  });
  it("cancelled expenses are not suggested", () => {
    expect(labelChoices([claim({ label: "Gone", cancelled: true }), claim({ label: "Kept" })])).toEqual(["Kept"]);
  });
  it("the latest expense with a description, ignoring case, accents and cancelled ones", () => {
    expect(latestByLabel(cs, "DR MARTIN, consultation")?.id).toBe("b");
    expect(latestByLabel(cs, "pharmacy")?.id).toBe("c");
    expect(latestByLabel(cs, "unknown")).toBeUndefined();
    expect(latestByLabel(cs, "  ")).toBeUndefined();
  });
});

describe("search is forgiving (audit)", () => {
  it("finds a word with a curly apostrophe typed with a straight one, and ignores double spaces", () => {
    const c = claim({ label: "Billet d\u2019avion" });
    expect(matchesSearch(c, "d'avion")).toBe(true);
    expect(matchesSearch(c, "billet   d\u2019avion")).toBe(true);
    expect(matchesSearch(claim({ label: "Billet d'avion" }), "d\u2019avion")).toBe(true);
  });
});

describe("recent everyday expenses", () => {
  const everyday = (p: Parameters<typeof claim>[0]) => claim({ category: "groceries", items: [], log: [], ...p });
  it("one dated or entered in the last week is in progress; the counters never count it twice", () => {
    const old = { t: Date.parse("2026-01-05T12:00:00Z"), text: "x" };
    const now = { t: Date.parse(`${TODAY}T10:00:00Z`), text: "x" };
    const cases: [ReturnType<typeof claim>, boolean][] = [
      [everyday({ date: TODAY }), true],
      [everyday({ date: "2026-06-09" }), true],
      [everyday({ date: "2026-06-08", log: [old] }), false],
      [everyday({ date: "2026-03-01", log: [now] }), true], // an old receipt entered today
      [everyday({ id: "rec:m:2026-03-01", date: "2026-03-01", log: [now] }), false], // the past of a new recurring model
      [everyday({ date: "2026-07-20", log: [old] }), true], // still ahead
      [everyday({ date: TODAY, archived: true }), false],
      [everyday({ date: TODAY, cancelled: true }), false],
    ];
    for (const [c, recent] of cases) {
      expect(matchesFilter(c, "in_progress", TODAY)).toBe(recent);
      expect(LIST_FILTERS.filter((f) => f !== "all" && f !== "to_chase" && matchesFilter(c, f, TODAY))).toHaveLength(1);
    }
  });
  it("comes after what needs an action and before what only waits, latest first", () => {
    const late = claim({ id: "late", items: [item({ due: "2026-06-01" })] });
    const wait = claim({ id: "wait", items: [item({ due: "2026-07-01" })] });
    const a = everyday({ id: "a", date: "2026-06-14" }), b = everyday({ id: "b", date: "2026-06-15" });
    expect(listClaims([wait, a, late, b], { filter: "in_progress", search: "", category: "all" }, TODAY).map((c) => c.id)).toEqual(["late", "b", "a", "wait"]);
  });
});
