import { act, renderHook } from '@testing-library/react-native';
import { toast } from '@/src/services/feedback/alerts';
import { useToastListener } from '../useToastListener';

describe('last Space removal notice', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.runOnlyPendingTimers();
    jest.useRealTimers();
  });

  it('survives a host replacement for the remaining lifetime only', () => {
    const original = renderHook(useToastListener);
    act(() => {
      toast.info('Old screen');
      toast.success('Removed', { retainOnRemount: true, duration: 3000 });
      jest.advanceTimersByTime(1000);
    });
    original.unmount();
    const next = renderHook(useToastListener);
    expect(next.result.current.toasts.map(t => t.message)).toEqual(['Removed']);
    act(() => jest.advanceTimersByTime(2000));
    expect(next.result.current.toasts).toEqual([]);
    next.unmount();
    expect(renderHook(useToastListener).result.current.toasts).toEqual([]);
  });

  it('delivers a result emitted between hosts and respects dismissal', () => {
    toast.warning('Cleanup failed', { retainOnRemount: true });
    const host = renderHook(useToastListener);
    expect(host.result.current.toasts[0].message).toBe('Cleanup failed');
    act(() => host.result.current.toasts[0].dismiss());
    host.unmount();
    expect(renderHook(useToastListener).result.current.toasts).toEqual([]);
  });
});
