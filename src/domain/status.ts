import type { Claim, ClaimStatus, Item, ItemState, Ymd } from "./types";
import { SHOP_CATEGORY } from "./types";

export function isShop(c: Claim): boolean {
  return c.category === SHOP_CATEGORY;
}

/** Every refund line is settled (paid in full, accepted as out of pocket, or refused): nothing more can come from this expense. */
export function allLinesSettled(c: Claim): boolean {
  return c.items.length > 0 && c.items.every((i) => i.refused || (i.received != null && (i.writeOff || i.received >= i.expected)));
}

/** The shop refused every line before the item was sent back: nothing to return any more. */
export function returnMoot(c: Claim): boolean {
  return isShop(c) && c.items.length > 0 && c.items.every((i) => i.refused);
}

/**
 * A claim that still has to be sent: needed, not sent, and something is still expected from it.
 * Once every line is settled (the payer paid without it, or refused) sending it would change nothing,
 * so it neither raises an alert nor makes the expense late.
 */
export function requestPending(c: Claim): boolean {
  return c.needsRequest && !c.sentDate && !allLinesSettled(c);
}

/** Shopping item not yet sent back: its refund lines are on hold. */
export function awaitingReturn(c: Claim): boolean {
  return isShop(c) && !c.returnedDate;
}

/** Amount still missing on a line that received something (0 if nothing received). */
export function gap(i: Item): number {
  return i.received == null ? 0 : i.expected - i.received;
}

export function itemState(c: Claim, i: Item, today: Ymd): ItemState {
  if (i.refused) return "refused";
  if (i.received != null) {
    if (gap(i) > 0) return i.writeOff ? "written_off" : "gap";
    return "received";
  }
  if (awaitingReturn(c)) return "pending";
  if (i.due && i.due < today) return i.expected > 0 ? "late" : "to_fill";
  return "pending";
}

export function itemOpen(c: Claim, i: Item, today: Ymd): boolean {
  const s = itemState(c, i, today);
  return s === "pending" || s === "late" || s === "gap" || s === "to_fill";
}

/** What is still expected on this line. */
export function itemRemaining(c: Claim, i: Item, today: Ymd): number {
  const s = itemState(c, i, today);
  if (s === "pending" || s === "late") return i.expected;
  if (s === "gap") return gap(i);
  return 0;
}

export function itemReceived(i: Item): number {
  return i.received ?? 0;
}

/**
 * What an expense really costs: paid − received − still to receive. THE rule, for every screen, budget and export.
 * Never below zero for one expense (a refund larger than the price does not pay for another expense), 0 when cancelled.
 */
export function outOfPocket(c: Claim, today: Ymd): number {
  return c.cancelled ? 0 : Math.max(0, c.amount - claimReceived(c) - claimRemaining(c, today));
}

/** Dated after today. Counted in the totals (and shown apart as "upcoming"), but not in the views of what was spent so far. */
export function isUpcoming(c: Claim, today: Ymd): boolean {
  return c.date > today;
}

/** Out-of-pocket of several expenses, and the part of it dated after today. */
export function outOfPocketTotals(claims: Claim[], today: Ymd): { total: number; upcoming: number } {
  let total = 0, upcoming = 0;
  for (const c of claims) {
    const cost = outOfPocket(c, today);
    total += cost;
    if (isUpcoming(c, today)) upcoming += cost;
  }
  return { total, upcoming };
}

/** Order of checks matters: it mirrors the prototype, except where noted (see tests/prototype-parity.test.ts). */
export function claimStatus(c: Claim, today: Ymd): ClaimStatus {
  if (c.cancelled) return "cancelled";
  // An item refused by the shop before it was sent back is over: nothing to return, nothing to wait for.
  if (awaitingReturn(c) && !returnMoot(c)) return c.returnBy && c.returnBy < today ? "late" : "to_return";
  if (requestPending(c) && c.claimBy && c.claimBy < today) return "late";
  // Nothing expected back: the expense is only tracked (groceries, family, a trip without a grant…). The same goes for
  // an item returned or a claim sent whose refund lines were all removed: nothing would ever end the wait.
  if (!c.items.length && !requestPending(c)) return "no_refund";
  const states = c.items.map((i) => itemState(c, i, today));
  const open = c.items.some((i) => itemOpen(c, i, today));
  if (!open && c.items.length) return states.includes("refused") ? "refused" : "received";
  if (states.includes("late")) return "late";
  if (states.includes("gap")) return "gap";
  if (requestPending(c)) return "to_send";
  if (states.includes("to_fill")) return "to_fill";
  return c.items.some((i) => i.received != null) ? "partial" : "pending";
}

/** A claim can be archived only once it is over. */
export function isClosed(c: Claim, today: Ymd): boolean {
  const s = claimStatus(c, today);
  return s === "received" || s === "refused" || s === "cancelled" || s === "no_refund";
}

export function claimRemaining(c: Claim, today: Ymd): number {
  if (c.cancelled) return 0;
  return c.items.reduce((s, i) => s + itemRemaining(c, i, today), 0);
}

export function claimReceived(c: Claim): number {
  if (c.cancelled) return 0;
  return c.items.reduce((s, i) => s + itemReceived(i), 0);
}

/** Earliest due date among open lines ("9999-12-31" if none), used for sorting. */
export function nextDue(c: Claim, today: Ymd): Ymd {
  const dues = c.items.filter((i) => itemOpen(c, i, today)).map((i) => i.due).filter(Boolean).sort();
  return dues[0] ?? "9999-12-31";
}
