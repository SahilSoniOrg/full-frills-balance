import { Animation } from '@/src/constants/design-tokens';

/** Delay before text search hits timeline observers (keystroke coalescing). */
export const JOURNAL_LIST_TEXT_SEARCH_DEBOUNCE_MS = Animation.observeDebounce;

/** Text passed to journal timeline SQL `LIKE` filters. */
export function normalizeJournalListSearchText(input: string): string {
  return input.trim();
}
