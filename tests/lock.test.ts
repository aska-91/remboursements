import { describe, expect, it } from "vitest";
import {
  AUTO_LOCK_CHOICES, DEFAULT_AUTO_LOCK, codeProblem, createLock, delayAfterFailures, readAttempts, readLock, recordFailure, recordSuccess,
  removeLock, secondsToWait, shouldLock, strengthenLock, verifyCode, writeLock,
} from "../src/lock/lock";

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), raw: m };
};
const FAST = 1000; // iterations: fast in tests, 600 000 in the app

describe("the code", () => {
  it("any text from 4 to 64 characters", () => {
    expect(codeProblem("123")).toBe("short");
    expect(codeProblem("1234")).toBeNull();
    expect(codeProblem("mot de passe très long mais correct")).toBeNull();
    expect(codeProblem("x".repeat(64))).toBeNull();
    expect(codeProblem("x".repeat(65))).toBe("long");
  });
  it("the right code opens, any other does not, accents and case count", async () => {
    const lock = await createLock("Été2026!", 5, FAST);
    expect(await verifyCode(lock, "Été2026!")).toBe(true);
    for (const bad of ["", "été2026!", "Ete2026!", "Été2026", "Été2026! ", "1234"]) expect(await verifyCode(lock, bad), bad).toBe(false);
  });
  it("the same code written two ways of Unicode is the same code", async () => {
    const lock = await createLock("été", 5, FAST); // "été" with combining accents
    expect(await verifyCode(lock, "été")).toBe(true);
  });
  it("the code itself is never stored: only a salted hash, different each time", async () => {
    const a = await createLock("secret-code", 5, FAST);
    const b = await createLock("secret-code", 5, FAST);
    expect(JSON.stringify(a)).not.toContain("secret-code");
    expect(a.salt).not.toBe(b.salt);
    expect(a.hash).not.toBe(b.hash);
    expect(await verifyCode(a, "secret-code")).toBe(true);
    expect(await verifyCode(b, "secret-code")).toBe(true);
  });
  it("a damaged lock never opens", async () => {
    const lock = await createLock("1234", 5, FAST);
    expect(await verifyCode({ ...lock, hash: "###" }, "1234")).toBe(false);
    expect(await verifyCode({ ...lock, salt: "" }, "1234")).toBe(false);
    expect(await verifyCode({ ...lock, hash: "" }, "1234")).toBe(false);
  });
});

describe("where the lock is kept", () => {
  it("is saved, read back, and removed together with the failed tries", async () => {
    const s = memory();
    expect(readLock(s)).toBeNull();
    const lock = await createLock("1234", 15, FAST);
    expect(writeLock(lock, s)).toBe(true);
    expect(readLock(s)).toEqual(lock);
    recordFailure(1000, s);
    removeLock(s);
    expect(readLock(s)).toBeNull();
    expect(readAttempts(s)).toEqual({ failures: 0, nextTryAt: 0 });
  });
  it("broken or missing storage does not crash, and a lock that was not saved is reported", async () => {
    const lock = await createLock("1234", 5, FAST);
    const broken = { getItem: () => "{nope", setItem: () => { throw new Error("full"); }, removeItem: () => { throw new Error("x"); } };
    expect(readLock(broken)).toBeNull();
    expect(writeLock(lock, broken)).toBe(false);
    expect(writeLock(lock, undefined)).toBe(false);
    expect(() => removeLock(broken)).not.toThrow();
    expect(readLock(undefined)).toBeNull();
  });
  it("garbage in storage is not a lock", () => {
    for (const raw of ['{"v":2}', '{"v":1,"salt":5,"hash":"x"}', '{"v":1,"salt":"a","hash":"b","iterations":0}', "[]", "null", "\"x\""]) {
      const s = memory();
      s.setItem("refund-tracker-lock", raw);
      expect(readLock(s), raw).toBeNull();
    }
  });
  it("an unreadable delay falls back to the default", async () => {
    const s = memory();
    const lock = { ...(await createLock("1234", 5, FAST)), autoLockMinutes: "soon" as unknown as number };
    s.setItem("refund-tracker-lock", JSON.stringify(lock));
    expect(readLock(s)!.autoLockMinutes).toBe(DEFAULT_AUTO_LOCK);
  });
});

describe("wrong tries", () => {
  it("waiting time grows: none, 5 s, 30 s, 5 min", () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7, 20].map(delayAfterFailures)).toEqual([0, 0, 0, 5_000, 5_000, 30_000, 30_000, 300_000, 300_000]);
  });
  it("counts in a row, survives a reload (stored), and a success clears it", () => {
    const s = memory();
    for (let k = 1; k <= 3; k++) recordFailure(10_000 * k, s);
    const a = readAttempts(s);
    expect(a.failures).toBe(3);
    expect(secondsToWait(a, 30_000)).toBe(5);
    expect(secondsToWait(a, 30_000 + 4_001)).toBe(1);
    expect(secondsToWait(a, 30_000 + 5_000)).toBe(0);
    recordSuccess(s);
    expect(readAttempts(s)).toEqual({ failures: 0, nextTryAt: 0 });
  });
  it("a wait written while the clock was wrong is cut once, so it really expires", () => {
    const s = memory();
    s.setItem("refund-tracker-lock-attempts", JSON.stringify({ failures: 9, nextTryAt: Date.now() + 10 * 365 * 86_400_000 }));
    const a = readAttempts(s);
    expect(a.nextTryAt).toBeLessThanOrEqual(Date.now() + 300_000);
    expect(JSON.parse(s.getItem("refund-tracker-lock-attempts")!).nextTryAt).toBe(a.nextTryAt);
  });
  it("a date far in the future (wrong clock) never locks out for more than 5 minutes", () => {
    expect(secondsToWait({ failures: 9, nextTryAt: Date.now() + 10 * 365 * 86_400_000 }, Date.now())).toBe(300);
  });
});

describe("automatic locking", () => {
  const base = { now: 1_000_000, lastActivity: 1_000_000, hiddenAt: null as number | null, autoLockMinutes: 5 };
  it("locks after the chosen time without activity, not before", () => {
    expect(shouldLock({ ...base, now: base.now + 5 * 60_000 - 1 })).toBe(false);
    expect(shouldLock({ ...base, now: base.now + 5 * 60_000 })).toBe(true);
  });
  it("locks when the app comes back after being in the background that long", () => {
    expect(shouldLock({ ...base, now: base.now + 2 * 60_000, hiddenAt: base.now })).toBe(false);
    expect(shouldLock({ ...base, now: base.now + 5 * 60_000, hiddenAt: base.now, lastActivity: base.now + 4 * 60_000 })).toBe(true);
  });
  it("a half-filled expense form gets three times the delay (at most half an hour more), then locks too", () => {
    for (const [minutes, limit] of [[1, 3], [5, 15], [15, 45], [30, 60]] as const) {
      const at = (m: number) => shouldLock({ ...base, autoLockMinutes: minutes, unsaved: true, now: base.lastActivity + m * 60_000 });
      expect(at(limit) && !at(limit - 0.1), String(minutes)).toBe(true);
    }
  });
  it("'only when I lock it' never locks by itself", () => {
    expect(shouldLock({ ...base, autoLockMinutes: 0, now: base.now + 999 * 60_000, hiddenAt: base.now })).toBe(false);
  });
  it("every choice is a whole number of minutes, with 'never' last", () => {
    expect([...AUTO_LOCK_CHOICES]).toEqual([1, 5, 15, 30, 0]);
  });
});

describe("codes hashed by an older version", () => {
  const memory = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  };
  it("still open, and are hashed again more strongly without changing the settings", async () => {
    const store = memory();
    const old = await createLock("1234", 15, FAST);
    writeLock(old, store);
    await strengthenLock(old, "1234", store, 2 * FAST);
    const now = readLock(store)!;
    expect(now).toMatchObject({ iterations: 2 * FAST, autoLockMinutes: 15 });
    expect(now.salt).not.toBe(old.salt);
    expect(await verifyCode(now, "1234")).toBe(true);
    await strengthenLock(now, "1234", store, 2 * FAST);
    expect(readLock(store)).toEqual(now); // once is enough
  });
  it("a code changed or removed meanwhile is not brought back", async () => {
    const store = memory();
    const old = await createLock("1234", 15, FAST);
    await strengthenLock(old, "1234", store, 2 * FAST);
    expect(readLock(store)).toBeNull();
    const other = await createLock("9999", 5, FAST);
    writeLock(other, store);
    await strengthenLock(old, "1234", store, 2 * FAST);
    expect(readLock(store)).toEqual(other);
  });
});
