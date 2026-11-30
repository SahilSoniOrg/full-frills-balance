import type { SelectionOverlayProps } from '@/src/components/shared/SelectionOverlay';
import type { HierarchyCandidateAccount } from '@/src/features/accounts/helpers/bulkHierarchyCandidates';
import type {
  AccountCardViewModel,
  AccountSectionViewModel,
} from '@/src/features/accounts/utils/transformAccounts';
import { AccountId } from '@/src/types/ids';

export type AccountsListActiveModal =
  | { type: 'actionSheet'; account: AccountCardViewModel }
  | { type: 'bulkRename' }
  | { type: 'bulkHierarchy' }
  | null;

export interface AccountsListModalsProps {
  activeModal: AccountsListActiveModal;
  onCloseModal: () => void;
  selectedAccountsList: AccountCardViewModel[];
  selectedCount: number;
  bulkParentCandidates: HierarchyCandidateAccount[];
  onBulkRenameSave: (namesByAccountId: Record<AccountId, string>) => Promise<void> | void;
  onBulkHierarchyMoveAssign: (parentId: AccountId | null) => Promise<void> | void;
  onViewDetails?: (account: AccountCardViewModel) => void;
  onEditAccount?: (account: AccountCardViewModel) => void;
  onRecolorAccount?: (account: AccountCardViewModel) => void;
  onReconcileAccount?: (account: AccountCardViewModel) => void;
  onToggleArchiveAccount?: (account: AccountCardViewModel) => void;
  onDeleteAccount?: (account: AccountCardViewModel) => void;
}

export interface AccountsListViewModel {
  sections: AccountSectionViewModel[];
  accountDisplayNames?: ReadonlyMap<AccountId, string>;
  onToggleSection: (title: string) => void;
  onToggleSectionSelect: (accountIds: AccountId[]) => void;
  onAccountPress: (accountId: AccountId) => void;
  onAccountLongPress: (account: AccountCardViewModel) => void;
  onAccountActionPress: (account: AccountCardViewModel) => void;
  selectedAccountIds: Set<AccountId>;
  isSelectionModeActive: boolean;
  selectionChrome?: SelectionOverlayProps;
  selectableAccountIds: AccountId[];
  modals: AccountsListModalsProps;
  onCollapseAccount: (accountId: AccountId) => void;
  onCreateAccount: () => void;
  onManageHierarchy: () => void;
  isLoading: boolean;
  error: Error | null;
  retry: () => void;
  version: number;
  netWorth: number;
  totalAssets: number;
  totalLiabilities: number;
  totalIncome: number;
  totalExpense: number;
  inflowPeriod: 'overall' | 'month' | '30days';
  setInflowPeriod: (period: 'overall' | 'month' | '30days') => void;
  inflowIncome: number;
  inflowExpense: number;
  isPeriodLoading: boolean;
  hasUnvaluedEntries?: boolean;
  currencyCode: string;
  activeTab: 'accounts' | 'categories';
  searchQuery: string;
  isSearching: boolean;
  onSearchChange: (query: string) => void;
  setIsSearching: (isSearching: boolean) => void;
  accountsForArchiveToggle: { archivedAt?: Date | number | null }[];
}

/** Props the list view actually reads — chrome/search live on the screen shell. */
export type AccountsListViewProps = Pick<
  AccountsListViewModel,
  | 'sections'
  | 'accountDisplayNames'
  | 'onToggleSection'
  | 'onToggleSectionSelect'
  | 'onAccountPress'
  | 'onAccountLongPress'
  | 'onAccountActionPress'
  | 'selectedAccountIds'
  | 'isSelectionModeActive'
  | 'modals'
  | 'onCollapseAccount'
  | 'onCreateAccount'
  | 'isLoading'
  | 'error'
  | 'retry'
  | 'netWorth'
  | 'totalAssets'
  | 'totalLiabilities'
  | 'inflowPeriod'
  | 'setInflowPeriod'
  | 'inflowIncome'
  | 'inflowExpense'
  | 'isPeriodLoading'
  | 'hasUnvaluedEntries'
  | 'currencyCode'
  | 'activeTab'
>;
