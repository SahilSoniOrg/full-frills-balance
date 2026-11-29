import { usePaginatedObservable } from '@/src/hooks/usePaginatedObservable';
import { asWorkplaceId, type WorkplaceId } from '@/src/types/ids';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { useLayoutEffect } from 'react';
import { of, Subject, throwError } from 'rxjs';

const workplaceId = asWorkplaceId('workplace-a');

describe('usePaginatedObservable', () => {
  it('commits only the new Workplace seed and resumes at page one after a paused switch', async () => {
    const otherWorkplaceId = asWorkplaceId('workplace-b');
    const oldStream = new Subject<string[]>();
    const newStream = new Subject<string[]>();
    const observeA = jest.fn(() => oldStream);
    const observeB = jest.fn(() => newStream);
    let resolveOldRows!: (rows: string[]) => void;
    const pendingOldRows = new Promise<string[]>(resolve => {
      resolveOldRows = resolve;
    });
    const enrich = (rows: string[]) =>
      rows.includes('pending-a') ? pendingOldRows : Promise.resolve(rows);
    const visible: { id: string; items: string[] }[] = [];
    const { result, rerender } = renderHook(
      ({ id, enabled }: { id: WorkplaceId; enabled: boolean }) => {
        const page = usePaginatedObservable({
          workplaceId: id,
          enabled,
          pageSize: 2,
          observe: id === workplaceId ? observeA : observeB,
          initialItems: () => [`cache-${id}`],
          enrich,
          suppressResetOnSearch: true,
        });
        useLayoutEffect(() => {
          visible.push({ id, items: page.items });
        }, [id, page.items]);
        return page;
      },
      { initialProps: { id: workplaceId, enabled: true } },
    );

    await act(async () => oldStream.next(['a1', 'a2']));
    act(() => result.current.loadMore());
    expect(observeA).toHaveBeenLastCalledWith(4, undefined, undefined);
    act(() => oldStream.next(['pending-a']));

    rerender({ id: otherWorkplaceId, enabled: false });
    expect(observeB).not.toHaveBeenCalled();
    expect(result.current.items).toEqual(['cache-workplace-b']);
    expect(result.current.isLoadingMore).toBe(false);

    rerender({ id: otherWorkplaceId, enabled: true });
    expect(observeB).toHaveBeenLastCalledWith(2, undefined, undefined);
    await act(async () => {
      resolveOldRows(['late-a']);
      newStream.next(['b1']);
    });
    expect(result.current.items).toEqual(['b1']);
    expect(visible.filter(entry => entry.id === otherWorkplaceId)).toEqual([
      { id: otherWorkplaceId, items: ['cache-workplace-b'] },
      { id: otherWorkplaceId, items: ['b1'] },
    ]);
  });

  it('settles a failed stream and retries without losing existing rows', async () => {
    const failure = new Error('Read failed');
    const observe = jest
      .fn()
      .mockReturnValueOnce(of(['a', 'b']))
      .mockReturnValueOnce(throwError(() => failure))
      .mockReturnValueOnce(of(['a', 'b', 'c']));
    const { result } = renderHook(() =>
      usePaginatedObservable({ workplaceId, pageSize: 2, observe }),
    );

    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.error).toBe(failure));
    expect(result.current.items).toEqual(['a', 'b']);
    expect(result.current.isLoading).toBe(false);
    expect(result.current.isLoadingMore).toBe(false);

    act(() => result.current.retry());
    await waitFor(() => expect(result.current.items).toEqual(['a', 'b', 'c']));
    expect(result.current.error).toBeNull();
    expect(result.current.isLoadingMore).toBe(false);
  });

  it('does not publish enrichment after its source stream fails', async () => {
    const stream = new Subject<string[]>();
    let resolve!: (value: string[]) => void;
    const pending = new Promise<string[]>(done => {
      resolve = done;
    });
    const observe = () => stream;
    const enrich = () => pending;
    const failure = new Error('Stream failed');
    const { result } = renderHook(() =>
      usePaginatedObservable({ workplaceId, pageSize: 2, observe, enrich }),
    );

    act(() => {
      stream.next(['raw']);
      stream.error(failure);
    });
    await act(async () => {
      resolve(['obsolete']);
      await pending;
    });

    expect(result.current.items).toEqual([]);
    expect(result.current.error).toBe(failure);
    expect(result.current.isLoading).toBe(false);
  });

  it('should load initial data', async () => {
    const observe = jest.fn().mockReturnValue(of(['a', 'b']));
    const { result } = renderHook(() =>
      usePaginatedObservable({
        workplaceId,
        pageSize: 2,
        observe,
      }),
    );

    await waitFor(() => {
      expect(result.current.items).toEqual(['a', 'b']);
      expect(result.current.isLoading).toBe(false);
    });
    expect(observe).toHaveBeenCalledWith(2, undefined, undefined);
  });

  it('should handle pagination (loadMore)', async () => {
    const observe = jest.fn((_limit, _range) => {
      // Return enough items to satisfy "hasMore" check (items.length >= limit)
      // Limit starts at 10. We need at least 10 items for first page, or more for loadMore
      return of(Array.from({ length: 25 }, (_, i) => `item-${i}`));
    });
    const { result } = renderHook(() =>
      usePaginatedObservable({
        workplaceId,
        observe,
        pageSize: 10,
      }),
    );

    // Initial load
    await waitFor(() => {
      expect(result.current.items.length).toBe(25);
    });

    // Load more
    act(() => result.current.loadMore());

    // Wait for limit to update
    await waitFor(() => {
      expect(observe).toHaveBeenCalledWith(20, undefined, undefined);
    });

    expect(observe).toHaveBeenLastCalledWith(20, undefined, undefined);
  });

  it('should set hasMore to false when fewer items returned than limit', async () => {
    // Limit is 10, but only 5 returned -> no more items
    const observe = jest.fn().mockReturnValue(of([1, 2, 3, 4, 5]));
    const { result } = renderHook(() =>
      usePaginatedObservable({
        workplaceId,
        pageSize: 10,
        observe,
      }),
    );

    await waitFor(() => {
      expect(result.current.hasMore).toBe(false);
    });
  });

  it('should reset pagination when dateRange changes', async () => {
    const observe = jest.fn((limit, _range) => of(Array(limit).fill('item')));
    const initialRange = { startDate: 100, endDate: 200 };
    const newRange = { startDate: 300, endDate: 400 };

    const { result, rerender } = renderHook(
      (props: any) =>
        usePaginatedObservable({
          workplaceId,
          observe,
          pageSize: 10,
          filter: props.range,
          getFilterKey: (f: any) => `${f.startDate}-${f.endDate}`,
        }),
      {
        initialProps: { range: initialRange },
      },
    );

    // Initial load
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    // Simulate loadMore to increase limit
    act(() => result.current.loadMore());
    // Verify limit increased
    await waitFor(() => expect(observe).toHaveBeenCalledWith(20, initialRange, undefined));

    // Change date range
    rerender({ range: newRange });

    // Should reset to page size (10)
    await waitFor(() => {
      expect(observe).toHaveBeenCalledWith(10, newRange, undefined);
    });
  });

  it('should enrich items if enrich function provided', async () => {
    const observe = jest.fn().mockReturnValue(of(['raw']));
    const enrich = jest.fn().mockResolvedValue(['enriched']);

    const { result } = renderHook(() =>
      usePaginatedObservable({
        workplaceId,
        pageSize: 10,
        observe,
        enrich,
      }),
    );

    await waitFor(() => {
      expect(result.current.items).toEqual(['enriched']);
    });
  });

  it('should pass searchQuery to observe', async () => {
    const observe = jest.fn().mockReturnValue(of([]));
    renderHook(() =>
      usePaginatedObservable({
        workplaceId,
        pageSize: 10,
        observe,
        searchQuery: 'test-query',
      }),
    );

    await waitFor(() => {
      expect(observe).toHaveBeenCalledWith(10, undefined, 'test-query');
    });
  });
});
