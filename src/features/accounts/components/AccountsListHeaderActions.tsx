import { AppConfig, Size } from '@/src/constants';
import { ShowArchivedButton } from '@/src/components/accounts/ShowArchivedButton';
import { Icon, IconButton } from '@/src/components/core';
import { SearchableTabHeaderActions } from '@/src/components/shared/SearchableTabHeaderActions';

type ArchiveAccountRef = { archivedAt?: Date | number | null };

export type AccountsListHeaderActionsProps = {
  isSearching: boolean;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  setIsSearching: (searching: boolean) => void;
  onManageHierarchy: () => void;
  accountsForArchiveToggle: readonly ArchiveAccountRef[];
  isActive?: boolean;
  covered?: boolean;
};

export function AccountsListHeaderActions({
  isSearching,
  searchQuery,
  onSearchChange,
  setIsSearching,
  onManageHierarchy,
  accountsForArchiveToggle,
  isActive = true,
  covered = false,
}: AccountsListHeaderActionsProps) {
  return (
    <SearchableTabHeaderActions
      isSearching={isSearching}
      searchQuery={searchQuery}
      onSearchChange={onSearchChange}
      onSearchExpandChange={setIsSearching}
      searchPlaceholder="Search accounts..."
      autoFocusSearch={isActive && !covered}
      searchEditable={!covered}
      leading={
        <IconButton
          name={Icon.Hierarchy}
          size={Size.iconSm}
          variant="surface"
          onPress={onManageHierarchy}
          accessibilityLabel={AppConfig.strings.accounts.manageHierarchy}
        />
      }
      archive={<ShowArchivedButton accounts={accountsForArchiveToggle} />}
    />
  );
}
