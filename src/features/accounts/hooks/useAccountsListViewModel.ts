import { buildListSelectionChrome } from '@/src/components/shared/buildSelectionChrome';
import { getCopyCatalog } from '@/src/constants/copy/copyRegistry';
import { useVisibleAccounts } from '@/src/contexts/ArchiveVisibilityScope';
import { useWorkplace } from '@/src/contexts/WorkplaceContext';
import {
  useAccountsGroupData,
  useAccountsGroupPreferences,
} from '@/src/features/accounts/AccountsGroupProvider';
import {
  AccountsListInflowPeriod,
  aggregateLeafPeriodIncomeExpense,
  AccountsListTab,
  filterAccountsBySearch,
  filterAccountSectionsForTab,
  filterAccountsForListTab,
  resolveInflowReportDateRange,
  resolveInflowTotals,
} from '@/src/features/accounts/helpers/accountsListHelpers';
import {
  getAccountTypeColorKey,
  getAccountTypeSectionTitle,
  type AccountTypeColorKey,
} from '@/src/design-system/accountPresentation';
import { computeSelectedAccountsTotal } from '@/src/features/accounts/helpers/selectedAccountsTotal';
import type {
  AccountsListActiveModal,
  AccountsListModalsProps,
  AccountsListViewModel,
} from '@/src/features/accounts/hooks/accountsListTypes';
import { useAccountActions } from '@/src/features/accounts/hooks/useAccountActions';
import { useAccountsBulkOperations } from '@/src/features/accounts/hooks/useAccountsBulkOperations';
import { useAccountsListActions } from '@/src/features/accounts/hooks/useAccountsListActions';
import {
  AccountCardViewModel,
  AccountSectionViewModel,
  transformAccountsToSections,
} from '@/src/features/accounts/utils/transformAccounts';
import { useTheme } from '@/src/hooks/use-theme';
import { useAccountDisplayPrefs } from '@/src/hooks/useAccountDisplayPrefs';
import { useCopyTone } from '@/src/hooks/useCopyTone';
import { usePersonAccountDisplayLabels } from '@/src/hooks/usePersonAccountDisplayLabels';
import { pruneSelectedIds } from '@/src/hooks/selectionState';
import { useSelection } from '@/src/hooks/useSelection';
import { reportService } from '@/src/services/report-service';
import { AccountId } from '@/src/types/ids';
import { logger } from '@/src/services/observability/logger';
import { usePrimaryPageNavigation } from '@/src/navigation/primaryPageNavigation';
import { useIsFocused } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

export type {
  AccountSectionViewModel,
  AccountsListActiveModal,
  AccountsListModalsProps,
  AccountsListViewModel,
};

export function useAccountsListViewModel(
  activeTab: AccountsListTab = 'accounts',
  enabled = true,
): AccountsListViewModel {
  const routeFocused = useIsFocused();
  const isFocused = routeFocused && enabled;
  const { theme, onContrast } = useTheme();
  const { copyTone } = useCopyTone();
  const { workplaceId, defaultCurrencyCode: workplaceCurrency } = useWorkplace();
  const { showAccountMonthlyStats } = useAccountDisplayPrefs();
  const { data: dashboardData, isLoading, error, retry, version } = useAccountsGroupData();
  const {
    collapsedSections,
    setCollapsedSections,
    expandedAccountIds,
    setExpandedAccountIds,
    searchQuery,
    setSearchQuery,
    isSearching,
    setIsSearching,
    inflowPeriod,
    setInflowPeriod: setInflowPeriodState,
    rollingPeriodTotals,
    setRollingPeriodTotals,
    isPeriodLoading,
    setIsPeriodLoading,
  } = useAccountsGroupPreferences();
  const pageNavigation = usePrimaryPageNavigation();
  const setPageSwipeLock = pageNavigation?.setPageSwipeLock;

  const [activeModal, setActiveModal] = useState<AccountsListActiveModal>(null);
  const selection = useSelection<AccountId>();
  const exitSelectionMode = selection.exitSelectionMode;
  useEffect(() => {
    const lockId = `accounts-modal:${activeTab}`;
    setPageSwipeLock?.(lockId, activeModal !== null);
    return () => setPageSwipeLock?.(lockId, false);
  }, [activeModal, activeTab, setPageSwipeLock]);
  const focusStartVersion = useRef<number | null>(null);
  const wasFocused = useRef(isFocused);

  useEffect(() => {
    if (wasFocused.current && !isFocused) exitSelectionMode();
    wasFocused.current = isFocused;
  }, [isFocused, exitSelectionMode]);

  const onToggleSection = useCallback(
    (title: string) => {
      setCollapsedSections(previous => {
        const next = new Set(previous);
        if (next.has(title)) next.delete(title);
        else next.add(title);
        return next;
      });
    },
    [setCollapsedSections],
  );

  const onCollapseAccount = useCallback(
    (accountId: AccountId) => {
      setExpandedAccountIds(previous => {
        const next = new Set(previous);
        if (next.has(accountId)) {
          next.delete(accountId);
        } else {
          next.add(accountId);
        }
        return next;
      });
    },
    [setExpandedAccountIds],
  );

  const setInflowPeriod = useCallback(
    (period: AccountsListInflowPeriod) => {
      setInflowPeriodState(period);
      if (period !== '30days') {
        setRollingPeriodTotals(null);
      }
    },
    [setInflowPeriodState, setRollingPeriodTotals],
  );

  const accounts = dashboardData.accounts;
  const personAccountLabels = usePersonAccountDisplayLabels();
  const accountDisplayNames = useMemo(
    () => new Map([...personAccountLabels].map(([id, labels]) => [id, labels.account])),
    [personAccountLabels],
  );

  const balancesByAccountId = useMemo(
    () => new Map(dashboardData.balances.map(b => [b.accountId, b])),
    [dashboardData.balances],
  );

  const { netWorth, totalAssets, totalLiabilities, totalEquity, totalIncome, totalExpense } =
    dashboardData.wealthSummary;

  const monthPeriodTotals = useMemo(() => {
    if (inflowPeriod !== 'month') return null;
    return aggregateLeafPeriodIncomeExpense(accounts, dashboardData.balances);
  }, [inflowPeriod, accounts, dashboardData.balances]);

  const previousInflowPeriodRef = useRef(inflowPeriod);

  useEffect(() => {
    const switchedTo30Days =
      previousInflowPeriodRef.current !== '30days' && inflowPeriod === '30days';
    previousInflowPeriodRef.current = inflowPeriod;

    if (!isFocused) {
      focusStartVersion.current = null;
      return;
    }
    if (inflowPeriod !== '30days') {
      setIsPeriodLoading(false);
      return;
    }
    // Refocus first replays the latest aggregate. Wait for that emission rather
    // than fetching once for the retained version and again for the fresh one.
    if (focusStartVersion.current === null) focusStartVersion.current = version;
    if ((!switchedTo30Days && version === focusStartVersion.current) || !workplaceId) {
      return;
    }

    let isMounted = true;
    Promise.resolve().then(() => {
      if (isMounted) {
        setIsPeriodLoading(true);
      }
    });

    const fetchTotals = async () => {
      try {
        const range = resolveInflowReportDateRange(inflowPeriod);
        if (!range) return;

        const { startDate, endDate } = range;
        const totals = await reportService.getIncomeVsExpense(
          workplaceId,
          startDate,
          endDate,
          workplaceCurrency,
        );

        if (isMounted) {
          setRollingPeriodTotals(totals);
          setIsPeriodLoading(false);
        }
      } catch (err) {
        logger.error('Failed to fetch period totals:', err);
        if (isMounted) {
          setIsPeriodLoading(false);
        }
      }
    };

    fetchTotals();

    return () => {
      isMounted = false;
    };
  }, [
    isFocused,
    inflowPeriod,
    workplaceId,
    workplaceCurrency,
    version,
    setIsPeriodLoading,
    setRollingPeriodTotals,
  ]);

  const periodTotals = inflowPeriod === 'month' ? monthPeriodTotals : rollingPeriodTotals;
  const { inflowIncome, inflowExpense } = useMemo(
    () =>
      resolveInflowTotals({
        inflowPeriod,
        totalIncome,
        totalExpense,
        periodTotals,
      }),
    [inflowPeriod, totalIncome, totalExpense, periodTotals],
  );
  const hasUnvaluedEntries =
    inflowPeriod === '30days' && rollingPeriodTotals?.hasUnvaluedEntries === true;

  const accountsForArchiveToggle = useMemo(
    () => filterAccountsForListTab(accounts, activeTab),
    [accounts, activeTab],
  );

  const { applyArchiveChanges } = useAccountActions(workplaceId);

  const onCloseModal = useCallback(() => {
    setActiveModal(null);
  }, []);

  const actions = useAccountsListActions({
    workplaceId,
    accounts,
    balancesByAccountId,
    expandedAccountIds,
    setExpandedAccountIds,
    activeTab,
    applyArchiveChanges,
  });

  const visibleAccounts = useVisibleAccounts(accounts);
  const displayAccounts = useMemo(
    () => filterAccountsBySearch(visibleAccounts, searchQuery, accountDisplayNames),
    [visibleAccounts, searchQuery, accountDisplayNames],
  );

  const allSelectableAccountIds = useMemo(() => {
    const tabAccounts = filterAccountsForListTab(displayAccounts, activeTab);
    return tabAccounts.map(a => a.id);
  }, [displayAccounts, activeTab]);

  const { selectedIds, setSelectedIds } = selection;
  useEffect(() => {
    if (selectedIds.size === 0) return;
    const pruned = pruneSelectedIds(selectedIds, allSelectableAccountIds);
    if (pruned === selectedIds) return;
    if (pruned.size === 0) exitSelectionMode();
    else setSelectedIds(pruned);
  }, [allSelectableAccountIds, exitSelectionMode, selectedIds, setSelectedIds]);

  const onAccountPress = useCallback(
    (accountId: AccountId) => {
      if (selection.isSelectionModeActive) {
        selection.toggleSelection(accountId);
        return;
      }
      actions.onAccountPress(accountId);
    },
    [selection, actions],
  );

  const onAccountLongPress = useCallback(
    (account: AccountCardViewModel) => {
      selection.onLongPressItem(account.id);
    },
    [selection],
  );

  const onAccountActionPress = useCallback(
    (account: AccountCardViewModel) => {
      if (!selection.isSelectionModeActive) {
        setActiveModal({ type: 'actionSheet', account });
      }
    },
    [selection.isSelectionModeActive],
  );

  const transformOptions = useMemo(
    () => ({
      balancesByAccountId,
      defaultCurrency: workplaceCurrency,
      showAccountMonthlyStats,
      collapsedSections,
      expandedAccountIds,
      theme,
      onContrast,
      totalAssets,
      totalLiabilities,
      totalEquity,
      totalIncome,
      totalExpense,
    }),
    [
      balancesByAccountId,
      workplaceCurrency,
      showAccountMonthlyStats,
      collapsedSections,
      expandedAccountIds,
      theme,
      onContrast,
      totalAssets,
      totalLiabilities,
      totalEquity,
      totalIncome,
      totalExpense,
    ],
  );

  const sections = useMemo(() => {
    void copyTone;
    const accountsForTab = filterAccountsForListTab(displayAccounts, activeTab);
    const rawSections = transformAccountsToSections(accountsForTab, transformOptions);
    return filterAccountSectionsForTab(rawSections, activeTab);
  }, [displayAccounts, transformOptions, activeTab, copyTone]);

  const bulk = useAccountsBulkOperations({
    workplaceId,
    accounts,
    selection,
    isBulkHierarchyOpen: activeModal?.type === 'bulkHierarchy',
    openModal: setActiveModal,
    closeModal: onCloseModal,
    applyArchiveChanges,
  });

  const modals: AccountsListModalsProps = useMemo(
    () => ({
      activeModal,
      onCloseModal,
      selectedAccountsList: bulk.selectedAccountsList,
      selectedCount: selection.selectedIds.size,
      bulkParentCandidates: bulk.bulkParentCandidates,
      onBulkRenameSave: bulk.handleBulkRenameSave,
      onBulkHierarchyMoveAssign: bulk.handleBulkHierarchyMoveAssign,
      onViewDetails: actions.onViewDetails,
      onEditAccount: actions.onEditAccount,
      onRecolorAccount: actions.onRecolorAccount,
      onReconcileAccount: actions.onReconcileAccount,
      onToggleArchiveAccount: actions.onToggleArchiveAccount,
      onDeleteAccount: actions.onDeleteAccount,
    }),
    [activeModal, onCloseModal, bulk, selection.selectedIds.size, actions],
  );

  const handleSelectAll = useCallback(() => {
    selection.selectAll(allSelectableAccountIds);
  }, [selection, allSelectableAccountIds]);

  const selectedTotal = useMemo(
    () => computeSelectedAccountsTotal(accounts, balancesByAccountId, selection.selectedIds),
    [accounts, balancesByAccountId, selection.selectedIds],
  );

  const selectionChrome = useMemo(() => {
    if (!selection.isSelectionModeActive) return undefined;
    const uiCopy = getCopyCatalog(copyTone).ui;
    const hasSelectedParent = accounts.some(
      account =>
        account.parentAccountId != null && selection.selectedIds.has(account.parentAccountId),
    );
    const sections = selectedTotal.sections.map(section => ({
      label: getAccountTypeSectionTitle(section.accountType),
      amounts: section.amounts,
      colorKey: getAccountTypeColorKey(section.accountType) as AccountTypeColorKey,
    }));
    const amountSummary = {
      label:
        sections.length === 1 && !hasSelectedParent
          ? sections[0].label
          : uiCopy.selection.directBalances,
      incomplete: selectedTotal.incomplete,
      sections,
    };
    return buildListSelectionChrome({
      selectedIds: selection.selectedIds,
      selectableIds: allSelectableAccountIds,
      itemTypeLabel:
        activeTab === 'categories'
          ? uiCopy.selection.itemTypes.category
          : uiCopy.selection.itemTypes.account,
      exitSelectionMode: selection.exitSelectionMode,
      selectAll: handleSelectAll,
      clearItems: selection.clearItems,
      amountSummary,
      actions: bulk.selectionActions,
    });
  }, [
    selection.isSelectionModeActive,
    selection.selectedIds,
    accounts,
    allSelectableAccountIds,
    activeTab,
    copyTone,
    selection.exitSelectionMode,
    handleSelectAll,
    selection.clearItems,
    selectedTotal,
    bulk.selectionActions,
  ]);

  return {
    sections,
    accountDisplayNames,
    onToggleSection,
    onToggleSectionSelect: selection.toggleMultiple,
    onAccountPress,
    onAccountLongPress,
    onAccountActionPress,
    selectedAccountIds: selection.selectedIds,
    isSelectionModeActive: selection.isSelectionModeActive,
    selectionChrome,
    selectableAccountIds: allSelectableAccountIds,
    modals,
    onCollapseAccount,
    onCreateAccount: actions.onCreateAccount,
    onManageHierarchy: actions.onManageHierarchy,
    isLoading,
    error,
    retry,
    version,
    netWorth,
    totalAssets,
    totalLiabilities,
    totalIncome,
    totalExpense,
    inflowPeriod,
    setInflowPeriod,
    inflowIncome,
    inflowExpense,
    isPeriodLoading,
    hasUnvaluedEntries,
    currencyCode: workplaceCurrency,
    searchQuery,
    isSearching,
    onSearchChange: setSearchQuery,
    setIsSearching,
    activeTab,
    accountsForArchiveToggle,
  };
}
