import { act, renderHook } from '@testing-library/react-native';
import { JOURNAL_LIST_TEXT_SEARCH_DEBOUNCE_MS } from '@/src/services/journal/journalListQueryTiming';
import { useDebouncedJournalListSearchText } from '../useDebouncedJournalListSearchText';

describe('useDebouncedJournalListSearchText', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('commits trimmed text after the debounce window', () => {
    const { result, rerender } = renderHook(
      ({ draft }: { draft: string }) => useDebouncedJournalListSearchText(draft),
      { initialProps: { draft: '' } },
    );

    expect(result.current.committed).toBe('');
    expect(result.current.isPending).toBe(false);

    rerender({ draft: '  latte  ' });
    expect(result.current.committed).toBe('');
    expect(result.current.isPending).toBe(true);

    act(() => {
      jest.advanceTimersByTime(JOURNAL_LIST_TEXT_SEARCH_DEBOUNCE_MS);
    });

    expect(result.current.committed).toBe('latte');
    expect(result.current.isPending).toBe(false);
  });

  it('coalesces rapid keystrokes into one commit', () => {
    const { result, rerender } = renderHook(
      ({ draft }: { draft: string }) => useDebouncedJournalListSearchText(draft),
      { initialProps: { draft: '' } },
    );

    rerender({ draft: 'c' });
    act(() => {
      jest.advanceTimersByTime(JOURNAL_LIST_TEXT_SEARCH_DEBOUNCE_MS - 50);
    });
    rerender({ draft: 'co' });
    rerender({ draft: 'coffee' });

    act(() => {
      jest.advanceTimersByTime(JOURNAL_LIST_TEXT_SEARCH_DEBOUNCE_MS);
    });

    expect(result.current.committed).toBe('coffee');
    expect(result.current.isPending).toBe(false);
  });
});
