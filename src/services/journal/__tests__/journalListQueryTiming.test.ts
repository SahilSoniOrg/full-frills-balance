import { Animation } from '@/src/constants/design-tokens';
import {
  JOURNAL_LIST_TEXT_SEARCH_DEBOUNCE_MS,
  normalizeJournalListSearchText,
} from '../journalListQueryTiming';

describe('journalListQueryTiming', () => {
  it('aligns text search debounce with observe debounce', () => {
    expect(JOURNAL_LIST_TEXT_SEARCH_DEBOUNCE_MS).toBe(Animation.observeDebounce);
  });

  it('normalizes search text for observers', () => {
    expect(normalizeJournalListSearchText('  coffee  ')).toBe('coffee');
    expect(normalizeJournalListSearchText('   ')).toBe('');
  });
});
