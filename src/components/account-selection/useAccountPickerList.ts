import type { AccountFields } from '@/src/types/plainDtos';
import { useVisibleAccounts } from '@/src/contexts/ArchiveVisibilityScope';
import { useCopyTone } from '@/src/hooks/useCopyTone';
import { AccountId } from '@/src/types/ids';
import { PlainAccount } from '@/src/types/plainDtos';
import { buildJournalPickerSections, type PersonPickerGroup } from './personAccountGrouping';
import { useCallback, useEffect, useMemo, useState } from 'react';

const EMPTY_ACCOUNTS: (AccountFields | PlainAccount)[] = [];

function useDebounce<T>(value: T, delay: number): T {
  const [debouncedValue, setDebouncedValue] = useState<T>(value);
  useEffect(() => {
    const handler = setTimeout(() => setDebouncedValue(value), delay);
    return () => clearTimeout(handler);
  }, [value, delay]);
  return debouncedValue;
}

export function useAccountPickerList({
  accounts,
  excludeParentAccounts,
  pinnedAccountIds = new Set<AccountId>(),
  enabled = true,
  peopleGroups,
  includeArchivedPeople = false,
}: {
  accounts: (AccountFields | PlainAccount)[];
  excludeParentAccounts: boolean;
  pinnedAccountIds?: ReadonlySet<AccountId>;
  enabled?: boolean;
  peopleGroups?: readonly PersonPickerGroup[];
  includeArchivedPeople?: boolean;
}) {
  const { copyTone } = useCopyTone();
  const [searchQuery, setSearchQuery] = useState('');
  const debouncedSearch = useDebounce(searchQuery, 150);
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(new Set());
  const isSearchMode = debouncedSearch.trim().length > 0;

  const visibleAccounts = useVisibleAccounts(enabled ? accounts : EMPTY_ACCOUNTS, pinnedAccountIds);

  const eligibleAccounts = useMemo(() => {
    if (!excludeParentAccounts) return visibleAccounts;
    const parents = new Set(accounts.map(account => account.parentAccountId).filter(Boolean));
    return visibleAccounts.filter(account => !parents.has(account.id));
  }, [accounts, excludeParentAccounts, visibleAccounts]);

  const filteredAccounts = useMemo(() => {
    if (eligibleAccounts.length === 0) return [];

    let result = eligibleAccounts;
    if (isSearchMode) {
      const q = debouncedSearch.toLowerCase().trim();
      result = eligibleAccounts.filter(
        a =>
          a.name.toLowerCase().includes(q) ||
          a.accountType.toLowerCase().includes(q) ||
          (a.currencyCode && a.currencyCode.toLowerCase().includes(q)) ||
          Boolean(
            peopleGroups?.some(
              group =>
                group.personName.toLowerCase().includes(q) && group.accountIds.includes(a.id),
            ),
          ),
      );
    }

    return result;
  }, [eligibleAccounts, debouncedSearch, isSearchMode, peopleGroups]);

  const sections = useMemo(() => {
    return enabled
      ? buildJournalPickerSections(filteredAccounts, peopleGroups, includeArchivedPeople, copyTone)
      : [];
  }, [enabled, filteredAccounts, peopleGroups, includeArchivedPeople, copyTone]);

  const toggleSection = useCallback((sectionKey: string) => {
    setCollapsedSections(prev => {
      const next = new Set(prev);
      if (next.has(sectionKey)) next.delete(sectionKey);
      else next.add(sectionKey);
      return next;
    });
  }, []);

  return {
    searchQuery,
    setSearchQuery,
    sections,
    eligibleAccounts,
    toggleSection,
    collapsedSections,
    isSearchMode,
    totalCount: visibleAccounts.length,
    filteredCount: filteredAccounts.length,
  };
}
