interface RnStartupTimingGlobal {
  rnStartupTiming?: {
    startTime?: unknown;
  };
  __BOOT_START_TIME__?: number;
  __HAS_MOUNTED_BEFORE__?: boolean;
}

export type StartupElapsedOrigin = 'rn_startup' | 'js_entry';

export interface StartupElapsed {
  ms: number;
  origin: StartupElapsedOrigin;
}

const hasPerfNow = () =>
  typeof performance !== 'undefined' && typeof performance.now === 'function';

const readNow = () => (hasPerfNow() ? performance.now() : Date.now());

let jsEntryTime: number | null = null;
let jsEntryUsesPerfClock = false;
let dashboardFirstUsableReached = false;
const dashboardFirstUsableListeners = new Set<() => void>();

function getGlobalState(): RnStartupTimingGlobal {
  return globalThis as unknown as RnStartupTimingGlobal;
}

/** Capture JS entry before crypto, Sentry or router evaluation runs. */
export function markStartupJsEntry(at?: number): number {
  const usesPerf = hasPerfNow();
  const timestamp = at ?? readNow();
  jsEntryTime = timestamp;
  jsEntryUsesPerfClock = usesPerf;
  const state = getGlobalState();
  state.__BOOT_START_TIME__ = timestamp;
  state.__HAS_MOUNTED_BEFORE__ = false;
  return timestamp;
}

function readValidatedRnStartTime(nowPerf: number): number | null {
  const raw = getGlobalState().rnStartupTiming?.startTime;
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0 || raw > nowPerf) {
    return null;
  }
  return raw;
}

/**
 * Returns elapsed launch time using validated `rnStartupTiming.startTime` when
 * available on the same `performance.now()` clock, or falls back to the early
 * JS entry mark. Never returns raw system-boot `performance.now()` values.
 */
export function getStartupElapsed(at?: number): StartupElapsed | null {
  const usesPerf = hasPerfNow();
  const current = at ?? readNow();

  if (usesPerf) {
    const rnStart = readValidatedRnStartTime(current);
    if (rnStart !== null) {
      return { ms: Math.max(0, Math.round(current - rnStart)), origin: 'rn_startup' };
    }
  }

  const state = getGlobalState();
  const fallbackStart =
    jsEntryTime !== null && jsEntryUsesPerfClock === usesPerf
      ? jsEntryTime
      : typeof state.__BOOT_START_TIME__ === 'number' && Number.isFinite(state.__BOOT_START_TIME__)
        ? state.__BOOT_START_TIME__
        : null;

  if (fallbackStart === null || current < fallbackStart) return null;
  return { ms: Math.max(0, Math.round(current - fallbackStart)), origin: 'js_entry' };
}

/** Returns elapsed ms from the early JS entry mark only. */
export function getJsEntryElapsedMs(at?: number): number | null {
  const usesPerf = hasPerfNow();
  const current = at ?? readNow();
  const state = getGlobalState();
  const start =
    jsEntryTime !== null && jsEntryUsesPerfClock === usesPerf
      ? jsEntryTime
      : typeof state.__BOOT_START_TIME__ === 'number' && Number.isFinite(state.__BOOT_START_TIME__)
        ? state.__BOOT_START_TIME__
        : null;
  if (start === null || current < start) return null;
  return Math.max(0, Math.round(current - start));
}

export function consumeFirstDashboardPaint(): { durationMs: number; isColdBoot: boolean } | null {
  const state = getGlobalState();
  if (
    typeof state.__BOOT_START_TIME__ !== 'number' ||
    !Number.isFinite(state.__BOOT_START_TIME__)
  ) {
    return null;
  }
  const elapsed = getStartupElapsed();
  const isColdBoot = !state.__HAS_MOUNTED_BEFORE__;
  state.__HAS_MOUNTED_BEFORE__ = true;
  state.__BOOT_START_TIME__ = undefined;
  if (!elapsed) return null;
  return { durationMs: elapsed.ms, isColdBoot };
}

/** Formats a numeric-only performance message allowed by production log sanitization. */
export function formatStartupPerformanceLog(
  name: string,
  durationMs: number,
  isCold?: boolean,
): string {
  const rounded = Math.max(0, Math.round(durationMs));
  return isCold === undefined
    ? `[Performance] ${name}: ${rounded}ms`
    : `[Performance] ${name}: ${rounded}ms (Cold: ${isCold})`;
}

/** Signals that the Dashboard has rendered its first usable state this launch. */
export function markDashboardFirstUsable(): void {
  if (dashboardFirstUsableReached) return;
  dashboardFirstUsableReached = true;
  const listeners = Array.from(dashboardFirstUsableListeners);
  dashboardFirstUsableListeners.clear();
  for (const listener of listeners) listener();
}

/**
 * Runs `callback` once the Dashboard reaches first usable state, or after
 * `fallbackMs` so non-dashboard entry points still proceed.
 */
export function onDashboardFirstUsable(callback: () => void, fallbackMs = 2000): () => void {
  if (dashboardFirstUsableReached) {
    callback();
    return () => {};
  }
  let done = false;
  const fire = () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    dashboardFirstUsableListeners.delete(fire);
    callback();
  };
  dashboardFirstUsableListeners.add(fire);
  const timer = setTimeout(fire, fallbackMs);
  return () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    dashboardFirstUsableListeners.delete(fire);
  };
}

export function resetStartupTimingForTests(): void {
  jsEntryTime = null;
  jsEntryUsesPerfClock = false;
  dashboardFirstUsableReached = false;
  dashboardFirstUsableListeners.clear();
  const state = getGlobalState();
  state.__BOOT_START_TIME__ = undefined;
  state.__HAS_MOUNTED_BEFORE__ = undefined;
}
