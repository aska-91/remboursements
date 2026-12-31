/**
 * Simple app lock: the app hides behind a code on this device.
 *
 * What it does: nothing of the app is shown (or even loaded) until the right code is typed;
 * only a salted hash of the code is stored, never the code itself.
 * What it does NOT do: encrypt the data. Anyone who can open the browser's developer tools,
 * or the exported backups, can still read it. The screens say so.
 */

export interface LockConfig {
  v: 1;
  /** Base64 salt and PBKDF2-SHA-256 hash of the code. */
  salt: string;
  hash: string;
  iterations: number;
  /** Minutes of inactivity (or in the background) before the app locks itself; 0 = only when asked. */
  autoLockMinutes: number;
}

/** For new codes; the number used is kept with each hash, so older ones still open (see strengthenLock). */
export const DEFAULT_ITERATIONS = 600_000;
export const MIN_CODE_LENGTH = 4;
export const MAX_CODE_LENGTH = 64;
/** Offered in the settings; 0 means "only when I lock it". */
export const AUTO_LOCK_CHOICES = [1, 5, 15, 30, 0] as const;
export const DEFAULT_AUTO_LOCK = 5;

const KEY = "refund-tracker-lock";
const ATTEMPTS_KEY = "refund-tracker-lock-attempts";
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function browserStore(): Store | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

// ---------- the code ----------

export type CodeProblem = "short" | "long";

/** The code is any text of 4 to 64 characters (digits, letters, words). */
export function codeProblem(code: string): CodeProblem | null {
  if (code.length < MIN_CODE_LENGTH) return "short";
  if (code.length > MAX_CODE_LENGTH) return "long";
  return null;
}

const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromBase64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function derive(code: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(code.normalize("NFKC")), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt: salt as BufferSource, iterations, hash: "SHA-256" }, key, 256);
  return new Uint8Array(bits);
}

export async function createLock(code: string, autoLockMinutes: number, iterations = DEFAULT_ITERATIONS): Promise<LockConfig> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return { v: 1, salt: toBase64(salt), hash: toBase64(await derive(code, salt, iterations)), iterations, autoLockMinutes };
}

/** Compares without stopping at the first difference. */
export async function verifyCode(config: LockConfig, code: string): Promise<boolean> {
  try {
    const expected = fromBase64(config.hash);
    const actual = await derive(code, fromBase64(config.salt), config.iterations);
    if (expected.length !== actual.length) return false;
    let diff = 0;
    for (let i = 0; i < expected.length; i++) diff |= expected[i]! ^ actual[i]!;
    return diff === 0;
  } catch {
    return false;
  }
}

/** A code that just opened the app, but whose hash dates from a weaker version, is hashed again. Silent: any failure keeps the old one. */
export async function strengthenLock(old: LockConfig, code: string, store: Store | undefined = browserStore(), iterations = DEFAULT_ITERATIONS): Promise<void> {
  if (old.iterations >= iterations) return;
  try {
    const stronger = await createLock(code, old.autoLockMinutes, iterations);
    const now = readLock(store);
    // Changed or removed meanwhile, here or in another window: nothing to do.
    if (now?.hash === old.hash && now.salt === old.salt) writeLock({ ...stronger, autoLockMinutes: now.autoLockMinutes }, store);
  } catch {
    // tried again at the next unlock
  }
}

// ---------- where the lock is kept ----------

export function readLock(store: Store | undefined = browserStore()): LockConfig | null {
  try {
    const raw = JSON.parse(store?.getItem(KEY) ?? "null") as Partial<LockConfig> | null;
    if (!raw || raw.v !== 1 || typeof raw.salt !== "string" || typeof raw.hash !== "string") return null;
    const iterations = Number(raw.iterations);
    const minutes = Number(raw.autoLockMinutes);
    if (!Number.isFinite(iterations) || iterations < 1) return null;
    return { v: 1, salt: raw.salt, hash: raw.hash, iterations, autoLockMinutes: Number.isFinite(minutes) && minutes >= 0 ? minutes : DEFAULT_AUTO_LOCK };
  } catch {
    return null;
  }
}

/** False when the browser cannot keep it (the lock would be lost at the next visit). */
export function writeLock(config: LockConfig, store: Store | undefined = browserStore()): boolean {
  try {
    store?.setItem(KEY, JSON.stringify(config));
    return !!store && readLock(store) !== null;
  } catch {
    return false;
  }
}

export function removeLock(store: Store | undefined = browserStore()): void {
  try {
    store?.removeItem(KEY);
    store?.removeItem(ATTEMPTS_KEY);
  } catch {
    // nothing to remove
  }
}

// ---------- wrong attempts ----------

export interface Attempts {
  failures: number;
  /** Time (ms) before which no new try is accepted. */
  nextTryAt: number;
}

/** Waiting time after the n-th wrong try in a row: none for the first two, then 5 s, 30 s, 5 min. */
export function delayAfterFailures(failures: number): number {
  if (failures < 3) return 0;
  if (failures < 5) return 5_000;
  if (failures < 7) return 30_000;
  return 300_000;
}

export function readAttempts(store: Store | undefined = browserStore()): Attempts {
  try {
    const raw = JSON.parse(store?.getItem(ATTEMPTS_KEY) ?? "null") as Partial<Attempts> | null;
    const failures = Number(raw?.failures);
    const next = Number(raw?.nextTryAt);
    const a = { failures: Number.isFinite(failures) && failures > 0 ? failures : 0, nextTryAt: Number.isFinite(next) && next > 0 ? next : 0 };
    // A time set while the clock was wrong must not outlast the longest wait: rewrite it once, so it really expires.
    const limit = Date.now() + 300_000;
    if (a.nextTryAt > limit) {
      a.nextTryAt = limit;
      writeAttempts(a, store);
    }
    return a;
  } catch {
    return { failures: 0, nextTryAt: 0 };
  }
}

function writeAttempts(a: Attempts, store: Store | undefined) {
  try {
    store?.setItem(ATTEMPTS_KEY, JSON.stringify(a));
  } catch {
    // the delay then only lasts until the page is reloaded
  }
}

export function recordFailure(now: number, store: Store | undefined = browserStore()): Attempts {
  const failures = readAttempts(store).failures + 1;
  const a = { failures, nextTryAt: now + delayAfterFailures(failures) };
  writeAttempts(a, store);
  return a;
}

export function recordSuccess(store: Store | undefined = browserStore()): void {
  try {
    store?.removeItem(ATTEMPTS_KEY);
  } catch {
    // nothing to clear
  }
}

/** Whole seconds to wait before the next try (0 = go ahead). A time far in the future (wrong clock) is capped. */
export function secondsToWait(a: Attempts, now: number): number {
  const ms = Math.min(a.nextTryAt - now, 300_000);
  return ms > 0 ? Math.ceil(ms / 1000) : 0;
}

// ---------- automatic locking ----------

export interface IdleInput {
  now: number;
  /** Last click, key press or touch. */
  lastActivity: number;
  /** When the app went to the background, or null while it is in the foreground. */
  hiddenAt: number | null;
  autoLockMinutes: number;
  /** An expense form holds something typed and not saved. */
  unsaved?: boolean;
}

/**
 * Locks after the chosen time of inactivity, or of being in the background (switching to another app).
 * A half-filled expense form is given more time (three times the delay, at most half an hour more), not forever.
 */
export function shouldLock({ now, lastActivity, hiddenAt, autoLockMinutes, unsaved }: IdleInput): boolean {
  if (autoLockMinutes <= 0) return false;
  const limit = (autoLockMinutes + (unsaved ? Math.min(2 * autoLockMinutes, 30) : 0)) * 60_000;
  if (hiddenAt != null && now - hiddenAt >= limit) return true;
  return now - lastActivity >= limit;
}
