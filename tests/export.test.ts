import { describe, expect, it } from "vitest";
import { buildCsv } from "../src/export/csv";
import { buildReportCsv } from "../src/export/reportCsv";
import { ALL_FILTER, buildReport } from "../src/domain/report";
import { backupExportedAt, buildBackup, isDemoBackup, parseBackup } from "../src/export/json";
import { importBackup } from "../src/domain/data";
import type { Doc } from "../src/domain/types";
import { claim, item, NOW, TODAY } from "./fixtures";

const rows = (csv: string) => csv.replace(/^﻿/, "").trimEnd().split("\r\n");

describe("CSV export", () => {
  it("both exports have the campaign or trip, under its own title", () => {
    const c = claim({ project: "=Rome 2026", category: "travel" });
    for (const csv of [buildCsv([c], TODAY), buildReportCsv(buildReport([c], ALL_FILTER, TODAY), TODAY)]) {
      const [head, row] = rows(csv).map((r) => r.split(";"));
      expect(row![head!.indexOf("Campaign or trip")]).toBe("'=Rome 2026");
      expect(row).toHaveLength(head!.length);
    }
  });
  it("one row per refund line, with header, BOM, ; separator and comma decimals", () => {
    const c = claim({
      date: "2026-06-01", label: "Dr Martin", amount: 3000, ref: "FS-1",
      items: [item({ source: "social_security", expected: 2000, received: 2000, receivedDate: "2026-06-05" }), item({ source: "mutuelle", expected: 950, received: 500 })],
      log: [{ t: NOW, text: "Expense created" }],
    });
    const csv = buildCsv([c], TODAY);
    expect(csv.startsWith("﻿")).toBe(true);
    const r = rows(csv);
    expect(r).toHaveLength(3);
    expect(r[0]!.split(";")).toHaveLength(28);
    const line2 = r[2]!.split(";");
    expect(line2.slice(0, 13)).toEqual(["01/06/2026", "Dr Martin", "General practitioner", "Health", "", "", "", "", "", "FS-1", "30,00", "Gap to chase", "no"]);
    expect(line2.slice(13, 20)).toEqual(["Mutuelle", "9,50", "30/06/2026", "5,00", "4,50", "", "Gap"]);
    expect(line2.at(-1)).toBe("15/06/2026 12:00 Expense created");
  });
  it("keeps an expense without lines", () => {
    expect(rows(buildCsv([claim({ items: [] })], TODAY))).toHaveLength(2);
  });
  it("quotes separators, quotes and new lines", () => {
    const r = rows(buildCsv([claim({ label: 'Shop; "A"', notes: "a\nb", items: [] })], TODAY));
    expect(r[1]).toContain('"Shop; ""A"""');
    expect(r[1]).toContain('"a\nb"');
  });
  it("neutralises text that a spreadsheet would run as a formula", () => {
    const r = rows(buildCsv([claim({ label: "=HYPERLINK(\"x\")", items: [] })], TODAY));
    expect(r[1]!.split(";")[1]).toBe(`"'=HYPERLINK(""x"")"`);
  });
});

describe("JSON backup", () => {
  it("round-trips everything, deletions included", () => {
    const doc: Doc = { version: 3, claims: [claim({ id: "a" })], budgets: [{ id: "b1", kind: "monthly", scope: "groceries", amount: 40000, mod: 3 }], recurring: [], deleted: { gone: 5 } };
    expect(parseBackup(buildBackup(doc, NOW), TODAY)).toEqual(doc);
  });
  it("round-trips recurring models", () => {
    const recurring = [{ id: "r1", label: "Mutuelle", category: "insurance" as const, subcategory: "", beneficiary: "Anna", project: "", amount: 4500, frequency: "monthly" as const, start: "2026-01-05", end: "2026-12-05", from: "2026-03-05", paused: true, mod: 3 }];
    const doc: Doc = { version: 3, claims: [], budgets: [], recurring, deleted: {} };
    expect(parseBackup(buildBackup(doc, NOW), TODAY)).toEqual(doc);
  });
  it("accepts a backup exported by the prototype", () => {
    const proto = JSON.stringify({ v: 2, claims: [{ id: "p", label: "Pharmacie", cat: "Pharmacie", amount: 12.5, items: [] }], deleted: {} }, null, 1);
    expect(parseBackup(proto, TODAY).claims[0]).toMatchObject({ category: "pharmacy", amount: 1250 });
  });
  it("rejects files that are not backups", () => {
    expect(() => parseBackup("not json", TODAY)).toThrow();
    expect(() => parseBackup('{"a":1}', TODAY)).toThrow();
  });
});

describe("import by merge", () => {
  const here: Doc = { version: 3, claims: [claim({ id: "a", mod: 10 }), claim({ id: "b", mod: 10 }), claim({ id: "c", mod: 10 })], deleted: {} };
  it("adds new, updates older, removes deleted, keeps newer local edits", () => {
    const file: Doc = {
      version: 3,
      claims: [claim({ id: "a", mod: 20, label: "newer" }), claim({ id: "b", mod: 5, label: "older" }), claim({ id: "n", mod: 1 })],
      deleted: { c: 15 },
    };
    const r = importBackup(here, file);
    expect([r.added, r.updated, r.removed]).toEqual([1, 1, 1]);
    expect(r.doc.claims.find((c) => c.id === "a")!.label).toBe("newer");
    expect(r.doc.claims.find((c) => c.id === "b")!.label).toBe("Visit");
  });
  it("importing the same data twice changes nothing", () => {
    const r = importBackup(here, structuredClone(here));
    expect([r.added, r.updated, r.removed]).toEqual([0, 0, 0]);
  });
});

describe("backups made in the demo", () => {
  const doc: Doc = { version: 3, claims: [claim({ id: "a" })], deleted: {} };
  it("are marked, and recognised", () => {
    expect(isDemoBackup(buildBackup(doc, NOW, true))).toBe(true);
    expect(isDemoBackup(buildBackup(doc, NOW))).toBe(false);
    expect(isDemoBackup(buildBackup(doc, NOW, false))).toBe(false);
  });
  it("a marked file is still a valid backup (the demo can import it back)", () => {
    expect(parseBackup(buildBackup(doc, NOW, true), TODAY).claims).toHaveLength(1);
  });
  it("garbage, prototype backups and other JSON are not demo backups", () => {
    for (const t of ["", "not json", "null", "[]", '{"demo":"yes"}', '{"v":2,"claims":[]}']) expect(isDemoBackup(t), t).toBe(false);
  });
});

describe("when a backup file was exported", () => {
  it("reads the export date; prototype files, bad dates and garbage have none", () => {
    expect(backupExportedAt(buildBackup({ version: 3, claims: [], deleted: {} }, NOW))).toBe(NOW);
    for (const t of ["", "x", "null", '{"v":2,"claims":[]}', '{"exportedAt":"not a date"}', '{"exportedAt":5}']) expect(backupExportedAt(t), t).toBeNull();
  });
});
