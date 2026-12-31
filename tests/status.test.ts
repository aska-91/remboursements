import { describe, expect, it } from "vitest";
import { claimReceived, claimRemaining, claimStatus, isClosed, itemState, nextDue } from "../src/domain/status";
import { buildAlerts, linesToFill } from "../src/domain/alerts";
import { matchesFilter } from "../src/domain/list";
import { datedReminders, digest } from "../src/domain/reminders";
import { claim, item, shop, TODAY } from "./fixtures";

describe("item state", () => {
  const c = claim();
  it("pending before the due date, late after it", () => {
    expect(itemState(c, item({ due: TODAY }), TODAY)).toBe("pending");
    expect(itemState(c, item({ due: "2026-06-14" }), TODAY)).toBe("late");
    expect(itemState(c, item({ due: "" }), TODAY)).toBe("pending");
  });
  it("received when received >= expected (overpayment included)", () => {
    expect(itemState(c, item({ received: 1000 }), TODAY)).toBe("received");
    expect(itemState(c, item({ received: 1200 }), TODAY)).toBe("received");
  });
  it("gap when less is received, written off once accepted", () => {
    expect(itemState(c, item({ received: 700 }), TODAY)).toBe("gap");
    expect(itemState(c, item({ received: 700, writeOff: true }), TODAY)).toBe("written_off");
    // a 0 € receipt is still a receipt
    expect(itemState(c, item({ received: 0 }), TODAY)).toBe("gap");
  });
  it("refused wins over everything", () => {
    expect(itemState(c, item({ refused: true, received: 1000 }), TODAY)).toBe("refused");
  });
  it("a return not yet shipped is never late", () => {
    const s = shop();
    expect(itemState(s, item({ due: "2026-01-01" }), TODAY)).toBe("pending");
    expect(itemState({ ...s, returnedDate: "2026-06-01" }, item({ due: "2026-01-01" }), TODAY)).toBe("late");
  });
});

describe("claim status", () => {
  it("cancelled first", () => {
    expect(claimStatus(claim({ cancelled: true, items: [item({ due: "2026-01-01" })] }), TODAY)).toBe("cancelled");
  });
  it("return to ship, late once the return deadline has passed", () => {
    expect(claimStatus(shop({ returnBy: "2026-06-20" }), TODAY)).toBe("to_return");
    expect(claimStatus(shop({ returnBy: "" }), TODAY)).toBe("to_return");
    expect(claimStatus(shop({ returnBy: "2026-06-14" }), TODAY)).toBe("late");
  });
  it("late when the claim deadline has passed without sending", () => {
    const c = claim({ needsRequest: true, claimBy: "2026-06-14", items: [item({ received: 400 }), item({ expected: 500 })] });
    expect(claimStatus(c, TODAY)).toBe("late");
    expect(claimStatus({ ...c, sentDate: "2026-06-10" }, TODAY)).not.toBe("late");
  });
  it("received / refused when every line is closed", () => {
    expect(claimStatus(claim({ items: [item({ received: 1000 }), item({ received: 500, writeOff: true })] }), TODAY)).toBe("received");
    expect(claimStatus(claim({ items: [item({ received: 1000 }), item({ refused: true })] }), TODAY)).toBe("refused");
  });
  it("late before gap before to_send before partial before pending", () => {
    const late = item({ due: "2026-06-01" });
    const gapI = item({ received: 500 });
    expect(claimStatus(claim({ items: [gapI, late] }), TODAY)).toBe("late");
    expect(claimStatus(claim({ items: [gapI, item()] }), TODAY)).toBe("gap");
    expect(claimStatus(claim({ needsRequest: true, items: [item({ received: 1000 }), item()] }), TODAY)).toBe("to_send");
    expect(claimStatus(claim({ items: [item({ received: 1000 }), item()] }), TODAY)).toBe("partial");
    expect(claimStatus(claim(), TODAY)).toBe("pending");
  });
  it("a claim without lines expects no refund, and is finished as far as refunds go", () => {
    expect(claimStatus(claim({ items: [] }), TODAY)).toBe("no_refund");
    expect(isClosed(claim({ items: [] }), TODAY)).toBe(true);
  });
  it("a claim without lines but with a request to send still has something to do", () => {
    expect(claimStatus(claim({ items: [], needsRequest: true, claimBy: "2027-01-01" }), TODAY)).toBe("to_send");
    expect(claimStatus(claim({ items: [], needsRequest: true, claimBy: "2026-01-01" }), TODAY)).toBe("late");
  });
  it("a purchase to return keeps its return steps even without lines; once returned, nothing is left to wait for", () => {
    expect(claimStatus(claim({ category: "item_return", store: "Zara", items: [] }), TODAY)).toBe("to_return");
    expect(claimStatus(claim({ category: "item_return", store: "Zara", items: [], returnedDate: "2026-06-10" }), TODAY)).toBe("no_refund");
  });
  it("a claim sent whose lines were all removed is finished too, and can be archived", () => {
    const sent = claim({ items: [], needsRequest: true, claimBy: "2026-01-01", sentDate: "2026-06-01" });
    expect(claimStatus(sent, TODAY)).toBe("no_refund");
    expect(isClosed(sent, TODAY)).toBe(true);
  });
  it("a line past its date without an expected amount asks for the amount, and is not late", () => {
    const zero = item({ expected: 0, due: "2026-06-01" });
    const c = claim({ items: [zero] });
    expect(itemState(c, zero, TODAY)).toBe("to_fill");
    expect(claimStatus(c, TODAY)).toBe("to_fill");
    expect(isClosed(c, TODAY)).toBe(false);
    expect(claimRemaining(c, TODAY)).toBe(0);
    expect(linesToFill([c, { ...c, archived: true }, { ...c, cancelled: true }], TODAY)).toHaveLength(1); // a quiet reminder, not an alert
    // Not a delay: no alert, no notification count, nothing in the calendar, not "to chase".
    expect(buildAlerts([c], TODAY)).toEqual([]);
    expect(digest([c], TODAY)).toEqual(digest([], TODAY));
    expect(datedReminders([claim({ items: [item({ expected: 0, due: "2026-07-01" })] })], TODAY)).toEqual([]);
    expect(matchesFilter(c, "to_chase", TODAY)).toBe(false);
    expect(matchesFilter(c, "in_progress", TODAY)).toBe(true);
    // A real delay or gap on another line comes first; before its date the line just waits.
    expect(claimStatus(claim({ items: [zero, item({ due: "2026-06-01" })] }), TODAY)).toBe("late");
    expect(claimStatus(claim({ items: [zero, item({ received: 500 })] }), TODAY)).toBe("gap");
    expect(claimStatus(claim({ items: [item({ expected: 0, due: "2026-07-01" })] }), TODAY)).toBe("pending");
    // An item not sent back yet keeps its line on hold.
    expect(itemState(shop({ returnedDate: "" }), zero, TODAY)).toBe("pending");
  });
  it("isClosed", () => {
    expect(isClosed(claim({ items: [item({ received: 1000 })] }), TODAY)).toBe(true);
    expect(isClosed(claim(), TODAY)).toBe(false);
    expect(isClosed(claim({ cancelled: true }), TODAY)).toBe(true);
  });
});

describe("claim amounts", () => {
  it("remaining = pending/late expected + missing part of gaps", () => {
    const c = claim({ items: [item({ expected: 1000 }), item({ expected: 2000, due: "2026-01-01" }), item({ expected: 1000, received: 300 }), item({ expected: 900, received: 100, writeOff: true }), item({ refused: true })] });
    expect(claimRemaining(c, TODAY)).toBe(1000 + 2000 + 700);
    expect(claimReceived(c)).toBe(400);
  });
  it("cancelled claims count for nothing", () => {
    const c = claim({ cancelled: true, items: [item({ received: 300 })] });
    expect(claimRemaining(c, TODAY)).toBe(0);
    expect(claimReceived(c)).toBe(0);
  });
  it("nextDue is the earliest due date among open lines", () => {
    const c = claim({ items: [item({ due: "2026-07-10" }), item({ due: "2026-07-01", received: 1000 }), item({ due: "2026-07-05" })] });
    expect(nextDue(c, TODAY)).toBe("2026-07-05");
    expect(nextDue(claim({ items: [] }), TODAY)).toBe("9999-12-31");
  });
});

describe("settled expenses stop asking for action (audit)", () => {
  it("a claim paid without ever being sent is received, not late, and raises no alert", () => {
    const c = claim({ id: "paid", needsRequest: true, claimBy: "2026-06-01", items: [item({ expected: 1000, received: 1000, receivedDate: "2026-05-20" })] });
    expect(claimStatus(c, TODAY)).toBe("received");
    expect(buildAlerts([c], TODAY)).toEqual([]);
    expect(datedReminders([c], TODAY)).toEqual([]);
    expect(isClosed(c, TODAY)).toBe(true);
  });
  it("but one still waiting for money is still late when its deadline has passed", () => {
    const c = claim({ id: "late", needsRequest: true, claimBy: "2026-06-01", items: [item({ expected: 1000, received: 400, receivedDate: "2026-05-20", due: "2026-07-01" }), item({ expected: 500, due: "2026-07-01" })] });
    expect(claimStatus(c, TODAY)).toBe("late");
  });
  it("an item refused by the shop before it was sent back is over: no return alert, can be archived", () => {
    const c = shop({ id: "r", returnBy: "2026-06-20", items: [item({ source: "retailer", expected: 3000, due: "", refused: true, refusedReason: "No longer accepted" })] });
    expect(claimStatus(c, TODAY)).toBe("refused");
    expect(buildAlerts([c], TODAY)).toEqual([]);
    expect(datedReminders([c], TODAY)).toEqual([]);
    expect(isClosed(c, TODAY)).toBe(true);
  });
  it("a shop item not refused is still to return", () => {
    expect(claimStatus(shop({ returnBy: "2026-06-20" }), TODAY)).toBe("to_return");
  });
});

describe("a partly paid claim still has to be sent (audit)", () => {
  it("keeps the sending alert while money is still missing", () => {
    const c = claim({ id: "p", needsRequest: true, claimBy: "2026-06-20", items: [item({ expected: 1000, received: 200, receivedDate: "2026-06-01", due: "2026-07-01" })] });
    expect(buildAlerts([c], TODAY).some((a) => a.kind === "request_soon")).toBe(true);
    expect(claimStatus({ ...c, claimBy: "2026-06-01" }, TODAY)).toBe("late");
  });
});
