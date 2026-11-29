/**
 * usePaginatedObservable - Generic hook for paginated observable data with enrichment
 *
 * Encapsulates common pagination logic:
 * - Pagination state management (currentLimit, hasMore, isLoadingMore)
 * - Date range key memoization for filter changes
 * - Filter change detection via refs (avoids full reload on pagination)
 * - Observable subscription lifecycle
 * - loadMore function
 * - Versioning to force re-renders on same-reference emissions
 */
import { useLayoutEffect, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Observable } from 'rxjs';
import type { WorkplaceId } from '@/src/types/ids';

export interface UsePaginatedObservableOptions<T, E = T, F = unknown> {
  workplaceId: WorkplaceId;
  /** Pause live reads while retaining rows and pagination. */
  enabled?: boolean;
  /** Number of items per page */
  pageSize: number;
  /** Optional filter object (previously dateRange) */
  filter?: F;
  /** Optional search query filter */
  searchQuery?: string;
  /** Factory function to create the observable */
  observe: (limit: number, filter?: F, searchQuery?: string) => Observable<T[]>;
  /** Optional enrichment function to transform raw items */
  enrich?: (items: T[], limit: number, filter?: F, searchQuery?: string) => Promise<E[]>;
  /** If true, filter changes don't clear the list or set isLoading to true */
  suppressResetOnSearch?: boolean;
  /** Optional key builder for filter to bypass object identity check */
  getFilterKey?: (filter: F) => string;
  /** Optional initial items to show while the first page loads (e.g. from cache) */
  initialItems?: E[] | (() => E[]);
}

export interface UsePaginatedObservableResult<E> {
  items: E[];
  isLoading: boolean;
  isLoadingMore: boolean;
  hasMore: boolean;
  loadMore: () => void;
  version: number;
  error: Error | null;
  retry: () => void;
}

type Page<E> = Omit<UsePaginatedObservableResult<E>, 'loadMore' | 'retry'> & {
  scope: { workplaceId: WorkplaceId };
  currentLimit: number;
  retryKey: number;
};

function createPage<E>(
  workplaceId: WorkplaceId,
  pageSize: number,
  initialItems: E[] | (() => E[]) | undefined,
  version: number,
): Page<E> {
  const items = typeof initialItems === 'function' ? initialItems() : (initialItems ?? []);
  return {
    scope: { workplaceId },
    items,
    isLoading: items.length === 0,
    isLoadingMore: false,
    hasMore: true,
    currentLimit: pageSize,
    version,
    error: null,
    retryKey: 0,
  };
}

export function usePaginatedObservable<T, E = T, F = unknown>(
  options: UsePaginatedObservableOptions<T, E, F>,
): UsePaginatedObservableResult<E> {
  const {
    workplaceId,
    pageSize,
    enabled = true,
    filter,
    searchQuery,
    observe,
    enrich,
    suppressResetOnSearch = false,
    getFilterKey,
    initialItems,
  } = options;

  const [storedPage, setPage] = useState(() => createPage(workplaceId, pageSize, initialItems, 0));
  let page = storedPage;
  if (page.scope.workplaceId !== workplaceId) {
    // Reset before children can render with the new Workplace and the old rows.
    page = createPage(workplaceId, pageSize, initialItems, page.version + 1);
    setPage(page);
  }

  const {
    scope,
    items,
    isLoading,
    isLoadingMore,
    hasMore,
    currentLimit,
    version,
    error,
    retryKey,
  } = page;
  const updatePage = useCallback(
    (update: (current: Page<E>) => Partial<Omit<Page<E>, 'scope'>> | null) => {
      setPage(current => {
        if (current.scope !== scope) return current;
        const patch = update(current);
        return patch ? { ...current, ...patch } : current;
      });
    },
    [scope],
  );

  // We rely on callers to either memoize `filter` or provide `getFilterKey`.
  // If neither is strictly followed, we fall back to object reference which might churn if inline,
  // but this enforces clean downstream state models.
  const structuralKey = useMemo(() => {
    if (!filter) return `none-${searchQuery || ''}`;
    const filterPart = getFilterKey ? getFilterKey(filter) : 'ref';
    return `${filterPart}-${searchQuery || ''}`;
  }, [filter, searchQuery, getFilterKey]);

  // Track active props in a ref for use in effects without causing churn
  const propsRef = useRef({
    observe,
    enrich,
    filter,
    searchQuery,
    suppressResetOnSearch,
    pageSize,
  });
  useLayoutEffect(() => {
    propsRef.current = { observe, enrich, filter, searchQuery, suppressResetOnSearch, pageSize };
  });

  // Track previous filter inputs to detect filter changes vs pagination
  const prevFilterRef = useRef({
    scope,
    structuralKey,
    observe,
    enrich,
    pageSize,
  });

  useEffect(() => {
    if (!enabled) return;
    // A replacement subscription must not display the previous stream's failure.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    updatePage(() => ({ error: null }));
    let isActive = true;
    let sequence = 0;

    const prev = prevFilterRef.current;
    const isStructuralChange =
      prev.scope === scope &&
      (prev.structuralKey !== structuralKey ||
        prev.observe !== observe ||
        prev.enrich !== enrich ||
        prev.pageSize !== pageSize);

    const {
      observe: currentObserve,
      enrich: currentEnrich,
      filter: currentFilter,
      searchQuery: currentQuery,
      suppressResetOnSearch: currentSuppress,
      pageSize: currentPageSize,
    } = propsRef.current;

    prevFilterRef.current = { scope, structuralKey, observe, enrich, pageSize };
    const shouldResetLimit =
      currentLimit !== currentPageSize && (prev.scope !== scope || isStructuralChange);
    if (isStructuralChange || shouldResetLimit) {
      const clearRows =
        isStructuralChange && !(currentSuppress && prev.structuralKey !== structuralKey);
      updatePage(() => ({
        hasMore: true,
        currentLimit: currentPageSize,
        ...(clearRows ? { items: [], isLoading: true, isLoadingMore: false } : {}),
      }));
      if (shouldResetLimit) return;
    }

    const observable = currentObserve(currentLimit, currentFilter, currentQuery);

    const settleError = (err: unknown) => {
      if (!isActive) return;
      const normalizedError = err instanceof Error ? err : new Error(String(err));
      updatePage(() => ({ error: normalizedError, isLoading: false, isLoadingMore: false }));
    };

    const subscription = observable.subscribe({
      next: async loaded => {
        const current = ++sequence;
        try {
          const rows = currentEnrich
            ? await currentEnrich(loaded, currentLimit, currentFilter, currentQuery)
            : (loaded as unknown as E[]);
          if (!isActive || current !== sequence) return;
          updatePage(page => ({
            items: [...rows],
            hasMore: loaded.length >= currentLimit,
            error: null,
            version: page.version + 1,
            isLoading: false,
            isLoadingMore: false,
          }));
        } catch (err) {
          if (!isActive || current !== sequence) return;
          settleError(err);
        }
      },
      error: err => {
        // A terminal stream failure owns the outcome, even if enrichment is pending.
        sequence += 1;
        settleError(err);
      },
    });

    return () => {
      isActive = false;
      subscription.unsubscribe();
    };
  }, [
    enabled,
    currentLimit,
    structuralKey,
    retryKey,
    observe,
    enrich,
    pageSize,
    scope,
    updatePage,
  ]);

  const loadMore = useCallback(() => {
    if (!enabled) return;
    updatePage(page =>
      page.isLoadingMore || !page.hasMore
        ? null
        : { isLoadingMore: true, currentLimit: page.currentLimit + pageSize },
    );
  }, [enabled, pageSize, updatePage]);

  const retry = useCallback(() => {
    updatePage(page => {
      const hasRows = page.items.length > 0;
      return {
        error: null,
        isLoading: !hasRows,
        isLoadingMore: hasRows,
        currentLimit: hasRows ? page.currentLimit : pageSize,
        retryKey: page.retryKey + 1,
      };
    });
  }, [pageSize, updatePage]);

  return {
    items,
    isLoading,
    isLoadingMore: enabled && isLoadingMore,
    hasMore,
    loadMore,
    version,
    error,
    retry,
  };
}
