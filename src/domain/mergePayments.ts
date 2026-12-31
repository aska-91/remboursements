/**
 * The money of one refund line, from two copies that both changed it.
 *
 * A line only stores a total; the journal says which payments and cancellations each copy knows. A total is not always the
 * sum of its payments: the same payment entered on two devices was counted once by an earlier merge, a cancelled receipt
 * leaves out what that copy knew then (not what it learned since), and older data may hold money without any entry. So each
 * total is first explained: which payments does it count? Then:
 * - a payment only one copy knows is added, except the same amount entered on both sides, counted once;
 * - a payment both know counts unless one of them cancelled it: a cancellation only concerns what its author could see;
 * - a sum above what is expected is not made: the larger of the two sides stays (0 expected = not known yet, no limit).
 */
import type { Cents, Timestamp } from "./types";

/** An entry of the journal about the money of the line, oldest first; no amount: everything received so far was cancelled. */
export interface MoneyEvent { t: Timestamp; amount?: Cents }
export interface MoneyCopy {
  total: Cents | null;
  /** What only this copy's journal has. */
  own: MoneyEvent[];
}
export interface Combined {
  total: Cents | null;
  /** True when this side brings something to the total. */
  counts: [boolean, boolean];
}

/** One way to explain a total. */
interface Reading {
  /** The part of the total that does not come from this copy's own payments. */
  rest: Cents;
  /** The payments known to both that it counts (looked for only when this copy cancelled a receipt). */
  known: Cents[];
  /** Its own payments that it counts. */
  own: Cents[];
  /** Its own payments left out because they are the same as one known to both. */
  twins: Cents[];
  /** How far-fetched this is. */
  cost: number;
}

const sum = (n: Cents[]) => n.reduce((s, x) => s + x, 0);
const amounts = (e: MoneyEvent[]): Cents[] => e.flatMap((x) => (x.amount ? [x.amount] : []));

/** `from` without the amounts of `taken`, each used once. */
function without(from: Cents[], taken: Cents[]): Cents[] {
  const left = [...taken];
  return from.filter((x) => { const k = left.indexOf(x); if (k >= 0) left.splice(k, 1); return k < 0; });
}
/** The amounts present in both, as many times as in the one that has fewer. */
const common = (a: Cents[], b: Cents[]) => without(a, without(a, b));

/** A line rarely has more than three payments. Beyond this many, only the latest ones are tried both ways (2^12 readings). */
const MAX_TRIED = 12;
/** Costs. When a cancelled payment may be either one, the one the other copy has not seen is taken as learned since: it is not lost. */
const LEFT_OUT = 1, UNEXPLAINED = 10, TOO_LITTLE = 5, MINE_LATER = 1, KNOWN_LATER = 3;

/** Every choice among `list`: the counted and the left out. */
function* choices<T>(list: T[], usual: (x: T) => boolean): Generator<[T[], T[]]> {
  const fixed = list.slice(0, Math.max(0, list.length - MAX_TRIED));
  const tried = list.slice(fixed.length);
  for (let bits = 0; bits < 1 << tried.length; bits++) {
    const counted = fixed.filter(usual), left = fixed.filter((x) => !usual(x));
    tried.forEach((x, k) => ((bits >> k) & 1 ? left : counted).push(x));
    yield [counted, left];
  }
}
const best = (readings: Reading[]): Reading | undefined => readings.reduce<Reading | undefined>((m, r) => (m && m.cost <= r.cost ? m : r), undefined);

/** The readings of a copy that cancelled nothing the other has not seen. `least`: what the entries known to both prove. */
function readings(c: MoneyCopy, known: Cents[], least: Cents): Reading[] {
  const out: Reading[] = [];
  for (const [own, left] of choices(amounts(c.own), () => true)) {
    const rest = (c.total ?? 0) - sum(own);
    if (rest < 0) continue;
    const cost = left.reduce((s, x) => s + (known.includes(x) || own.includes(x) ? LEFT_OUT : UNEXPLAINED), rest < least ? TOO_LITTLE : 0);
    out.push({ rest, known, own, twins: left.filter((x) => known.includes(x)), cost });
  }
  return out;
}

/** The reading of a copy that cancelled a receipt: what came after, and what it learned since from another device. */
function afterCancel(c: MoneyCopy, known: MoneyEvent[]): Reading {
  const cancelled = c.own.reduce((t, e) => (e.amount ? t : Math.max(t, e.t)), 0);
  const all = [...known.map((e) => ({ ...e, mine: false })), ...c.own.map((e) => ({ ...e, mine: true }))].filter((e) => e.amount).sort((a, b) => a.t - b.t);
  const after = (e: MoneyEvent) => e.t > cancelled;
  const found: Reading[] = [];
  for (const [counted, left] of choices(all, after)) {
    if (sum(amounts(counted)) !== (c.total ?? 0)) continue;
    const cost = left.reduce((s, e) => s + (!after(e) ? 0 : counted.some((x) => x.amount === e.amount) ? LEFT_OUT : UNEXPLAINED), 0) +
      counted.reduce((s, e) => s + (after(e) ? 0 : e.mine ? MINE_LATER : KNOWN_LATER), 0);
    const k = amounts(counted.filter((e) => !e.mine));
    found.push({ rest: sum(k), known: k, own: amounts(counted.filter((e) => e.mine)), twins: amounts(left.filter((e) => e.mine && after(e) && k.includes(e.amount!))), cost });
  }
  return best(found) ?? { rest: 0, known: [], own: c.total ? [c.total] : [], twins: [], cost: Infinity };
}

export function combineMoney(a: MoneyCopy, b: MoneyCopy, known: MoneyEvent[], expected: Cents): Combined {
  const paid = amounts(known);
  const undone = (e: MoneyEvent[]) => e.some((x) => !x.amount);
  const [ua, ub] = [undone(a.own), undone(b.own)];
  // At least the payments known to both since the last cancellation known to both, the same amount counted once.
  const last = known.reduce((t, e) => (e.amount ? t : Math.max(t, e.t)), -1);
  const least = sum([...new Set(amounts(known.filter((e) => e.t > last)))]);

  let kept: Cents, ownA: Cents[], ownB: Cents[];
  if (!ua && !ub) {
    // Nothing cancelled: both count the same thing for what both know.
    const [ra, rb] = [readings(a, paid, least), readings(b, paid, least)];
    let found: { a: Reading; b: Reading; cost: number; total: Cents } | undefined;
    for (const x of ra) for (const y of rb) {
      if (x.rest !== y.rest) continue;
      const cost = x.cost + y.cost, total = x.rest + sum(x.own) + sum(without(y.own, x.own));
      if (!found || cost < found.cost || (cost === found.cost && total > found.total)) found = { a: x, b: y, cost, total };
    }
    if (!found) {
      // The journals do not add up: what each side alone knows on top of the other's total, the more careful of the two.
      const [oa, ob] = [best(ra)?.own ?? amounts(a.own), best(rb)?.own ?? amounts(b.own)];
      const [ta, tb] = [a.total ?? 0, b.total ?? 0];
      const larger = Math.max(ta, tb);
      const total = Math.max(larger, Math.min(ta + sum(without(ob, oa)), tb + sum(without(oa, ob))));
      return { total: expected > 0 && total > expected ? larger : total, counts: [true, true] };
    }
    kept = found.a.rest; ownA = found.a.own; ownB = found.b.own;
  } else {
    const read = (c: MoneyCopy, u: boolean) => (u ? afterCancel(c, known) : best(readings(c, paid, least))) ?? { rest: 0, known: [], own: amounts(c.own), twins: [], cost: Infinity };
    const [x, y] = [read(a, ua), read(b, ub)];
    kept = ua && ub ? sum(common(x.known, y.known)) : ua ? x.rest : y.rest;
    // The payment both knew is cancelled, but the same one was also entered here: that entry stands.
    const back = (r: Reading, other: Reading, cancelled: boolean) => (cancelled ? [...r.own, ...common(r.twins, without(paid, other.known))] : r.own);
    ownA = back(x, y, ub); ownB = back(y, x, ua);
  }
  const [sideA, sideB] = [kept + sum(ownA), kept + sum(ownB)];
  const sumOfAll = sideA + sum(without(ownB, ownA));
  const total = expected > 0 && sumOfAll > expected ? Math.max(sideA, sideB) : sumOfAll;
  // A side whose money was all cancelled by the other brings nothing.
  return { total: total || (ua || ub ? null : a.total ?? b.total), counts: [ua || !ub || ownA.length > 0, ub || !ua || ownB.length > 0] };
}
