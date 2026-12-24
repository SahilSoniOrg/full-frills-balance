import { recordEvidence } from './evidence';
import { database } from '@/src/data/database/Database';
import { storage } from '@/src/data/storage/storage';
import { Q } from '@nozbe/watermelondb';

export type TrackedSubscription =
  { unsubscribe: () => void } | { remove: () => void } | (() => void);

export interface LeakGuardOptions {
  checkTimers?: boolean;
  checkConsole?: boolean;
  checkStorageKeys?: boolean;
  allowedConsoleWarnings?: readonly RegExp[];
  allowedConsoleErrors?: readonly RegExp[];
  allowedNewStorageKeys?: readonly (string | RegExp)[];
}

export interface LeakSummary {
  danglingTimeouts: number;
  danglingIntervals: number;
  consoleErrors: string[];
  consoleWarnings: string[];
  leakedStorageKeys: string[];
  unclosedSubscriptions: number;
}

interface TimerRecord {
  kind: 'timeout' | 'interval';
  delay: number;
  stack: string;
}

function formatMessage(args: unknown[]): string {
  return args
    .map(arg => {
      if (arg instanceof Error) return arg.stack ?? arg.message;
      if (typeof arg === 'string') return arg;
      try {
        return JSON.stringify(arg);
      } catch {
        return String(arg);
      }
    })
    .join(' ');
}

function matchesAny(value: string, patterns: readonly (string | RegExp)[]): boolean {
  return patterns.some(pattern =>
    typeof pattern === 'string' ? value === pattern : pattern.test(value),
  );
}

export class LeakGuard {
  private readonly options: Required<
    Pick<LeakGuardOptions, 'checkTimers' | 'checkConsole' | 'checkStorageKeys'>
  > &
    LeakGuardOptions;
  private readonly activeTimers = new Map<unknown, TimerRecord>();
  private readonly trackedSubscriptions = new Set<{
    sub: TrackedSubscription;
    closed: boolean;
  }>();
  private readonly consoleErrors: string[] = [];
  private readonly consoleWarnings: string[] = [];
  private initialStorageKeys = new Set<string>();
  private started = false;
  private stopped = false;

  private originalSetTimeout: typeof globalThis.setTimeout | null = null;
  private originalClearTimeout: typeof globalThis.clearTimeout | null = null;
  private originalSetInterval: typeof globalThis.setInterval | null = null;
  private originalClearInterval: typeof globalThis.clearInterval | null = null;
  private originalConsoleError: typeof console.error | null = null;
  private originalConsoleWarn: typeof console.warn | null = null;

  constructor(options: LeakGuardOptions = {}) {
    this.options = {
      checkTimers: options.checkTimers ?? true,
      checkConsole: options.checkConsole ?? true,
      checkStorageKeys: options.checkStorageKeys ?? false,
      ...options,
    };
  }

  start(): this {
    if (this.started) return this;
    this.started = true;

    if (this.options.checkStorageKeys) {
      this.initialStorageKeys = new Set(storage.getAllKeys());
    }

    if (this.options.checkTimers) {
      const origSetTimeout = globalThis.setTimeout;
      const origClearTimeout = globalThis.clearTimeout;
      const origSetInterval = globalThis.setInterval;
      const origClearInterval = globalThis.clearInterval;

      this.originalSetTimeout = origSetTimeout;
      this.originalClearTimeout = origClearTimeout;
      this.originalSetInterval = origSetInterval;
      this.originalClearInterval = origClearInterval;

      const activeTimers = this.activeTimers;

      const wrappedSetTimeout: typeof globalThis.setTimeout = Object.assign(
        (handler: TimerHandler, timeout?: number, ...args: unknown[]) => {
          const delay = typeof timeout === 'number' ? timeout : 0;
          const stack = new Error().stack ?? '';
          const isWorkQueueDiagnostic =
            delay === 1500 && stack.includes('@nozbe/watermelondb/Database/WorkQueue');
          const isRnLayoutAnimationReset = stack.includes(
            'Libraries/LayoutAnimation/LayoutAnimation',
          );

          let handle: ReturnType<typeof origSetTimeout> | number;
          if (typeof handler === 'function') {
            const wrappedHandler = (...cbArgs: unknown[]) => {
              activeTimers.delete(handle);
              handler(...cbArgs);
            };
            handle = origSetTimeout(wrappedHandler, timeout, ...args);
          } else {
            handle = origSetTimeout(handler as never, timeout, ...args);
          }

          if (!isWorkQueueDiagnostic && !isRnLayoutAnimationReset) {
            activeTimers.set(handle, { kind: 'timeout', delay, stack });
          }
          return handle as ReturnType<typeof origSetTimeout>;
        },
        origSetTimeout,
      );

      const wrappedClearTimeout: typeof globalThis.clearTimeout = (id?: unknown) => {
        if (id !== undefined) {
          activeTimers.delete(id);
        }
        origClearTimeout(id as ReturnType<typeof origSetTimeout>);
      };

      const wrappedSetInterval: typeof globalThis.setInterval = Object.assign(
        (handler: TimerHandler, timeout?: number, ...args: unknown[]) => {
          const delay = typeof timeout === 'number' ? timeout : 0;
          const stack = new Error().stack ?? '';
          const handle = origSetInterval(handler as never, timeout, ...args);
          activeTimers.set(handle, { kind: 'interval', delay, stack });
          return handle;
        },
        origSetInterval,
      );

      const wrappedClearInterval: typeof globalThis.clearInterval = (id?: unknown) => {
        if (id !== undefined) {
          activeTimers.delete(id);
        }
        origClearInterval(id as ReturnType<typeof origSetInterval>);
      };

      globalThis.setTimeout = wrappedSetTimeout;
      globalThis.clearTimeout = wrappedClearTimeout;
      globalThis.setInterval = wrappedSetInterval;
      globalThis.clearInterval = wrappedClearInterval;
    }

    if (this.options.checkConsole) {
      this.originalConsoleError = console.error;
      this.originalConsoleWarn = console.warn;

      console.error = (...args: unknown[]) => {
        const formatted = formatMessage(args);
        if (!matchesAny(formatted, this.options.allowedConsoleErrors ?? [])) {
          this.consoleErrors.push(formatted);
        }
        this.originalConsoleError?.(...args);
      };

      console.warn = (...args: unknown[]) => {
        const formatted = formatMessage(args);
        if (!matchesAny(formatted, this.options.allowedConsoleWarnings ?? [])) {
          this.consoleWarnings.push(formatted);
        }
        this.originalConsoleWarn?.(...args);
      };
    }

    return this;
  }

  trackSubscription(sub: TrackedSubscription): () => void {
    const entry = { sub, closed: false };
    this.trackedSubscriptions.add(entry);
    return () => {
      if (entry.closed) return;
      entry.closed = true;
      if (typeof sub === 'function') {
        sub();
      } else if ('unsubscribe' in sub) {
        sub.unsubscribe();
      } else {
        sub.remove();
      }
    };
  }

  clearDanglingTimers(): void {
    for (const [handle, record] of this.activeTimers.entries()) {
      if (record.kind === 'timeout') {
        this.originalClearTimeout?.(handle as ReturnType<typeof setTimeout>);
      } else {
        this.originalClearInterval?.(handle as ReturnType<typeof setInterval>);
      }
    }
    this.activeTimers.clear();
  }

  restore(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.clearDanglingTimers();

    if (this.originalSetTimeout) globalThis.setTimeout = this.originalSetTimeout;
    if (this.originalClearTimeout) globalThis.clearTimeout = this.originalClearTimeout;
    if (this.originalSetInterval) globalThis.setInterval = this.originalSetInterval;
    if (this.originalClearInterval) globalThis.clearInterval = this.originalClearInterval;
    if (this.originalConsoleError) console.error = this.originalConsoleError;
    if (this.originalConsoleWarn) console.warn = this.originalConsoleWarn;
  }

  snapshot(): LeakSummary {
    let danglingTimeouts = 0;
    let danglingIntervals = 0;
    for (const record of this.activeTimers.values()) {
      if (record.kind === 'timeout') danglingTimeouts++;
      else danglingIntervals++;
    }

    const leakedStorageKeys = this.options.checkStorageKeys
      ? storage
          .getAllKeys()
          .filter(
            key =>
              !this.initialStorageKeys.has(key) &&
              !matchesAny(key, this.options.allowedNewStorageKeys ?? []),
          )
      : [];

    let unclosedSubscriptions = 0;
    for (const entry of this.trackedSubscriptions) {
      if (!entry.closed) unclosedSubscriptions++;
    }

    return {
      danglingTimeouts,
      danglingIntervals,
      consoleErrors: [...this.consoleErrors],
      consoleWarnings: [...this.consoleWarnings],
      leakedStorageKeys,
      unclosedSubscriptions,
    };
  }

  assertClean(): void {
    const summary = this.snapshot();
    const timerStacks = Array.from(this.activeTimers.values()).map(
      record =>
        `[${record.kind} ${record.delay}ms] ${record.stack.split('\n').slice(1, 5).join(' | ')}`,
    );

    const problems: string[] = [];
    if (summary.danglingTimeouts > 0 || summary.danglingIntervals > 0) {
      problems.push(
        `Dangling timers (${summary.danglingTimeouts} timeouts, ${summary.danglingIntervals} intervals): ${timerStacks.join('; ')}`,
      );
    }
    if (summary.consoleErrors.length > 0) {
      problems.push(
        `Console errors (${summary.consoleErrors.length}): ${summary.consoleErrors.join(' | ')}`,
      );
    }
    if (summary.consoleWarnings.length > 0) {
      problems.push(
        `Console warnings (${summary.consoleWarnings.length}): ${summary.consoleWarnings.join(' | ')}`,
      );
    }
    if (summary.leakedStorageKeys.length > 0) {
      problems.push(`Leaked MMKV keys: ${summary.leakedStorageKeys.join(', ')}`);
    }
    if (summary.unclosedSubscriptions > 0) {
      problems.push(`Unclosed tracked subscriptions: ${summary.unclosedSubscriptions}`);
    }

    recordEvidence({
      kind: 'resources',
      timers: this.options.checkTimers,
      console: this.options.checkConsole,
      storage: this.options.checkStorageKeys,
      subscriptions: this.trackedSubscriptions.size,
      clean: !problems.length,
    });
    this.restore();

    if (problems.length > 0) {
      throw new Error(`LeakGuard detected resource/runtime leaks:\n- ${problems.join('\n- ')}`);
    }
  }
}

export async function withLeakGuard<T>(
  fn: (guard: LeakGuard) => Promise<T> | T,
  options?: LeakGuardOptions,
): Promise<T> {
  const guard = new LeakGuard(options).start();
  let primaryError: unknown = null;
  let hasPrimaryError = false;
  let result!: T;

  try {
    result = await fn(guard);
  } catch (error) {
    primaryError = error;
    hasPrimaryError = true;
  }

  try {
    guard.assertClean();
  } catch (leakError) {
    if (!hasPrimaryError) {
      throw leakError;
    }
    throw new Error(`${String(primaryError)}\nAdditionally: ${String(leakError)}`, {
      cause: primaryError,
    });
  }

  if (hasPrimaryError) {
    throw primaryError;
  }
  return result;
}

export function assertNoWorkplaceStorageLeaks(workplaceId: string): void {
  const leakedKeys = storage.getAllKeys().filter(key => key.includes(workplaceId));
  if (leakedKeys.length > 0) {
    throw new Error(
      `Workplace storage leak for "${workplaceId}": found residual MMKV keys [${leakedKeys.join(', ')}]`,
    );
  }
}

export async function assertNoWorkplaceDatabaseLeaks(
  workplaceId: string,
  tableNames: readonly string[],
): Promise<void> {
  const leftovers: string[] = [];
  for (const table of tableNames) {
    const count = await database.collections
      .get(table)
      .query(Q.where('workplace_id', workplaceId))
      .fetchCount();
    if (count > 0) {
      leftovers.push(`${table}=${count}`);
    }
  }
  if (leftovers.length > 0) {
    throw new Error(
      `Workplace DB leak for "${workplaceId}": residual rows remain in [${leftovers.join(', ')}]`,
    );
  }
}
