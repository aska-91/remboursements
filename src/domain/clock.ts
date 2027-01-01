/**
 * Protection against a device whose clock is clearly wrong (an empty battery puts it back to 1970, a mistyped year sends
 * it to 2036). Dates of last change decide which copy wins when two are merged, so one wrong clock could make a device win
 * for years. Two rules:
 * - Nothing is recorded while the clock is clearly wrong (`clockProblem`); the app says so and how to put it right. A clock
 *   that only seems wrong because the app was left alone for years can be vouched for (`trustClock`).
 * - A time read from a file or from the device that is more than a year ahead cannot be true: it is brought back when it is
 *   read (`settleClaimTimes`, `settleTime`), unless it is the clock of this device that is wrong. The time it gets never
 *   depends on when it is read: the same record is read several times (at the start, then again by each save), and a later
 *   reading must not make it more recent than what was changed in between. What is on the device is then written back
 *   corrected (see `indexedDbStorage`).
 *
 * Below a year nothing is touched: the clock that is wrong could just as well be the one of this device, a few months late,
 * and bringing back the date of a deletion would then bring back the expense deleted.
 */
import type { Claim, DocEntry, Item, Timestamp } from "./types";

const DAY = 86_400_000;
const YEAR = 365 * DAY;
/** A device this long after both the app's build and the last recorded change has a wrong clock, not an old app. */
const MAX_SILENCE = 5 * YEAR;

export type ClockProblem = "past" | "future";

let builtAt = 0;
let trustedAt = 0;
/** When this version of the app was built: no correct clock can be before it. Given once, at start-up. */
export function setBuildTime(t: Timestamp): void {
  builtAt = Number.isFinite(t) && t > 0 ? t : 0;
  trustedAt = 0;
}

/** Whether a clock found wrong may be right all the same: a possible year, only a very long time after anything known. */
export function mayBeRight(now: Timestamp): boolean {
  return now > builtAt && new Date(now).getUTCFullYear() <= 2100;
}

/**
 * The person says that the clock is right, for as long as the app stays open. The first change recorded then vouches for it
 * at the next starts. It counts as one more known date, no more: a clock that jumps years ahead afterwards is still refused.
 */
export function trustClock(now: Timestamp): void {
  if (mayBeRight(now)) trustedAt = now;
}

/** What is wrong with the clock, or null. `lastKnown`: the latest change recorded, so that an app never updated keeps working. */
export function clockProblem(now: Timestamp, lastKnown: Timestamp = 0): ClockProblem | null {
  const year = new Date(now).getUTCFullYear();
  if (!(year >= 2000) || (builtAt && now < builtAt - 2 * DAY)) return "past";
  if (year > 2100 || (builtAt && now > Math.max(builtAt, lastKnown, trustedAt) + MAX_SILENCE)) return "future";
  return null;
}

/** The latest time that can be true, seen from this device; no limit when its own clock is wrong. */
const latestPossible = (now: Timestamp): Timestamp => (clockProblem(now) ? Infinity : now + YEAR);

/**
 * Where the times that cannot be true are brought back: the last days before this rule was published, whatever the time and
 * the day they are read. A correct clock is always later (`clockProblem` refuses one before the build), so anything changed
 * since wins, while a deletion still wins over the older backups. Never change it: two versions of the app must agree.
 */
const SETTLED = Date.UTC(2026, 11, 14);
const LAST_YEAR = Date.UTC(2101, 0, 1);

/** The time of a budget, a recurring expense or a deletion. Those brought back keep their order (a fraction of a millisecond apart, if need be). */
export function settleTime(t: Timestamp, now: Timestamp): Timestamp {
  return t > latestPossible(now) ? SETTLED + (Math.min(t, LAST_YEAR) - SETTLED) / 2000 : t; // less than fourteen days after SETTLED
}

/**
 * An expense whose times cannot all be true: the wrong ones are put right after the last one that can be, in the same
 * order, a millisecond apart. Not at a fixed time, as above: the times of the journal say which actions two copies have in
 * common, so two devices must bring back the same entry to the same time, whatever the day they do it.
 */
export function settleClaimTimes(c: Claim, now: Timestamp): Claim {
  const limit = latestPossible(now);
  if (!(c.mod > limit) && !c.log.some((l) => l.t > limit) && !c.items.some((i) => (i.mod ?? 0) > limit)) return c; // the usual case, kept fast: every action marks one of them
  const times = [c.mod, ...Object.values(c.at ?? {}), ...c.log.map((l) => l.t), ...c.items.flatMap((i) => [i.mod ?? 0, ...Object.values(i.at ?? {})]),
    ...(c.docs ?? []).flatMap((d) => [d.mod ?? 0, ...Object.values(d.at ?? {})]), ...(c.attachments ?? []).flatMap((f) => [f.mod ?? 0, f.addedAt])] as Timestamp[];
  const wrong = [...new Set(times.filter((t) => t > limit))].sort((a, b) => a - b);
  let last = times.reduce((m, t) => (t <= limit && t > m ? t : m), 0);
  // Nothing to go by: the same day and time in a year that can be, always the same one (before any deletion made since).
  if (!last) for (last = wrong[0]!; last > SETTLED; ) last -= YEAR;
  const settled = new Map(wrong.map((t, k) => [t, last + k + 1]));
  const fix = (t: Timestamp) => settled.get(t) ?? t;
  const fixAll = <T extends object>(at: T): T => Object.fromEntries(Object.entries(at).map(([k, t]) => [k, fix(t as Timestamp)])) as T;
  const line = <T extends Item | DocEntry>(i: T): T => ({ ...i, ...(i.mod ? { mod: fix(i.mod) } : {}), ...(i.at ? { at: fixAll(i.at) } : {}) });
  return { ...c, mod: fix(c.mod), ...(c.at ? { at: fixAll(c.at) } : {}), log: c.log.map((l) => ({ ...l, t: fix(l.t) })), items: c.items.map((i) => line(i)),
    ...(c.docs ? { docs: c.docs.map((d) => line(d)) } : {}),
    ...(c.attachments ? { attachments: c.attachments.map((f) => ({ ...f, addedAt: fix(f.addedAt), ...(f.mod ? { mod: fix(f.mod) } : {}) })) } : {}) };
}
