import {
  JOURNAL_LIST_TEXT_SEARCH_DEBOUNCE_MS,
  normalizeJournalListSearchText,
} from '@/src/services/journal/journalListQueryTiming';
import { useEffect, useState } from 'react';

/**
 * Debounces the journal search field before subscription to paginated observers.
 * UI should bind to the raw `draft`; pass `committed` to `useJournalEntryList`.
 */
export function useDebouncedJournalListSearchText(draft: string): {
  committed: string;
  isPending: boolean;
} {
  const normalizedDraft = normalizeJournalListSearchText(draft);
  const [committed, setCommitted] = useState(normalizedDraft);

  useEffect(() => {
    if (normalizedDraft === committed) return;
    const timer = setTimeout(
      () => setCommitted(normalizedDraft),
      JOURNAL_LIST_TEXT_SEARCH_DEBOUNCE_MS,
    );
    return () => clearTimeout(timer);
  }, [normalizedDraft, committed]);

  return {
    committed,
    isPending: normalizedDraft !== committed,
  };
}
