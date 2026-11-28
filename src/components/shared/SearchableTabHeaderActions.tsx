import { InlineSearchField } from '@/src/components/core';
import { PrivacyToggleButton } from '@/src/components/shared/PrivacyToggleButton';
import { Spacing } from '@/src/constants';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

export type SearchableTabHeaderActionsProps = {
  isSearching: boolean;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  onSearchExpandChange: (searching: boolean) => void;
  searchPlaceholder: string;
  /** Leading controls hidden while search is expanded (e.g. hierarchy). */
  leading?: ReactNode;
  /** Archive control — pass `null` when there is nothing archived to show. */
  archive?: ReactNode;
  autoFocusSearch?: boolean;
  searchEditable?: boolean;
};

/** Tab chrome: optional leading + archive + expanding search + privacy (always last). */
export function SearchableTabHeaderActions({
  isSearching,
  searchQuery,
  onSearchChange,
  onSearchExpandChange,
  searchPlaceholder,
  leading,
  archive,
  autoFocusSearch = false,
  searchEditable = true,
}: SearchableTabHeaderActionsProps) {
  return (
    <View style={[styles.headerActions, isSearching && styles.headerActionsSearchActive]}>
      {!isSearching ? leading : null}
      {archive}
      <InlineSearchField
        value={searchQuery}
        onChangeText={onSearchChange}
        onExpandChange={onSearchExpandChange}
        placeholder={searchPlaceholder}
        autoFocus={autoFocusSearch}
        editable={searchEditable}
      />
      {!isSearching ? <PrivacyToggleButton /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
  },
  headerActionsSearchActive: {
    flex: 1,
    minWidth: 0,
  },
});
