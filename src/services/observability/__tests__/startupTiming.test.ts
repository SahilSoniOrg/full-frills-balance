import { sanitizeLogMessage } from '../privacy/diagnostics';
import {
  consumeFirstDashboardPaint,
  formatStartupPerformanceLog,
  getStartupElapsed,
  markDashboardFirstUsable,
  markStartupJsEntry,
  onDashboardFirstUsable,
  resetStartupTimingForTests,
} from '../startupTiming';

describe('startupTiming', () => {
  const globalTiming = globalThis as unknown as {
    rnStartupTiming?: { startTime?: unknown };
  };

  beforeEach(() => {
    resetStartupTimingForTests();
    delete globalTiming.rnStartupTiming;
  });

  afterEach(() => {
    delete globalTiming.rnStartupTiming;
  });

  it('prefers validated rnStartupTiming.startTime over JS entry', () => {
    globalTiming.rnStartupTiming = { startTime: 1000 };
    markStartupJsEntry(1200);

    expect(getStartupElapsed(1550)).toEqual({ ms: 550, origin: 'rn_startup' });
  });

  it('falls back to JS entry when rnStartupTiming.startTime is missing or invalid', () => {
    markStartupJsEntry(1200);

    globalTiming.rnStartupTiming = { startTime: 5000 };
    expect(getStartupElapsed(1550)).toEqual({ ms: 350, origin: 'js_entry' });

    globalTiming.rnStartupTiming = { startTime: -1 };
    expect(getStartupElapsed(1550)).toEqual({ ms: 350, origin: 'js_entry' });
  });

  it('consumes first dashboard paint once', () => {
    markStartupJsEntry(100);
    const spy = jest.spyOn(performance, 'now').mockReturnValue(420);
    try {
      expect(consumeFirstDashboardPaint()).toEqual({ durationMs: 320, isColdBoot: true });
      expect(consumeFirstDashboardPaint()).toBeNull();
    } finally {
      spy.mockRestore();
    }
  });

  it('emits performance logs preserved by production log sanitization', () => {
    const line = formatStartupPerformanceLog('Startup.SplashHidden', 456.4, true);
    expect(line).toBe('[Performance] Startup.SplashHidden: 456ms (Cold: true)');
    expect(sanitizeLogMessage(line)).toBe(line);
  });

  it('runs first-usable listeners once on signal or fallback timeout', () => {
    jest.useFakeTimers();
    try {
      const signalled = jest.fn();
      onDashboardFirstUsable(signalled, 2000);
      expect(signalled).not.toHaveBeenCalled();

      markDashboardFirstUsable();
      markDashboardFirstUsable();
      expect(signalled).toHaveBeenCalledTimes(1);

      const immediate = jest.fn();
      onDashboardFirstUsable(immediate, 2000);
      expect(immediate).toHaveBeenCalledTimes(1);

      resetStartupTimingForTests();
      const timedOut = jest.fn();
      onDashboardFirstUsable(timedOut, 500);
      jest.advanceTimersByTime(499);
      expect(timedOut).not.toHaveBeenCalled();
      jest.advanceTimersByTime(1);
      expect(timedOut).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });
});
