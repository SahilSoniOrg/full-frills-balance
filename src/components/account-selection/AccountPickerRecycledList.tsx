import { AccountPickerPill } from './AccountPickerList';
import { ColoredDot } from '@/src/components/core/ColoredDot';
import { ListSectionHeader } from '@/src/components/shared/ListSectionHeader';
import { AppConfig } from '@/src/constants';
import { NewPersonActionPill } from './NewPersonActionPill';
import { AppIcon, AppText, Icon, PressScaleTouchable } from '@/src/components/core';
import {
  formatPersonPickerLabel,
  isPersonPickerSelection,
  type PersonPickerGroup,
} from './personAccountGrouping';
import { Opacity, Size } from '@/src/constants/design-tokens';
import { accountSectionDotColor } from '@/src/design-system/accountPresentation';
import { useTheme } from '@/src/hooks/use-theme';
import { EMPTY_ACCOUNT_ID, type AccountId } from '@/src/types/ids';
import type { AccountFields } from '@/src/types/plainDtos';
import { withOpacity } from '@/src/design-system/colorMath';
import { FlashList } from '@shopify/flash-list';
import { useCallback, useMemo, type ReactNode } from 'react';
import { View } from 'react-native';
import { accountPickerStyles as styles } from './AccountPickerPanel.styles';
import {
  buildAccountPickerRows,
  type AccountPickerListItem,
  type AccountPickerSections,
} from './accountPickerRows';

export const MAX_LIST_HEIGHT = 400;

export function AccountPickerSection({
  section,
  index,
  collapsed,
  toggleSection,
  onCreatePersonRequest,
  peopleWithoutEligibleAccounts = [],
  children,
}: {
  section: AccountPickerSections[number];
  index: number;
  collapsed: boolean;
  toggleSection: (key: string) => void;
  onCreatePersonRequest?: () => void;
  peopleWithoutEligibleAccounts?: readonly PersonPickerGroup[];
  children?: ReactNode;
}) {
  const { theme } = useTheme();
  const count = section.data.length + peopleWithoutEligibleAccounts.length;
  const subtitle =
    section.key === 'people'
      ? AppConfig.strings.common.personCount(count)
      : AppConfig.strings.accounts.accountCount(count);
  return (
    <View
      style={[
        styles.sectionBlock,
        index > 0 && [
          styles.sectionDivider,
          { borderTopColor: withOpacity(theme.border, Opacity.active) },
        ],
      ]}
    >
      <ListSectionHeader
        size="sm"
        title={section.title}
        subtitle={subtitle}
        expanded={!collapsed}
        onToggle={() => toggleSection(section.key)}
        leading={<ColoredDot color={accountSectionDotColor(section, theme)} rounded={false} />}
        trailing={
          onCreatePersonRequest ? (
            <NewPersonActionPill onPress={onCreatePersonRequest} />
          ) : undefined
        }
        style={styles.sectionTouchable}
        accessibilityHint={collapsed ? 'Expand section' : 'Collapse section'}
      />
      {children}
    </View>
  );
}

function PersonPickerPills({
  people,
  onSelectPerson,
}: {
  people: readonly PersonPickerGroup[];
  onSelectPerson: (person: PersonPickerGroup) => void;
}) {
  const { theme } = useTheme();
  return (
    <>
      {people.map(person => (
        <PressScaleTouchable
          key={person.personId}
          accessibilityRole="button"
          accessibilityLabel={person.personName}
          onPress={() => onSelectPerson(person)}
          surfaceStyle={[
            styles.personPill,
            { borderColor: withOpacity(theme.transfer, Opacity.muted) },
          ]}
          testID={`account-picker-person-${person.personId}`}
        >
          <AppIcon name={Icon.User} size={Size.iconXs} color={theme.transfer} />
          <AppText variant="caption" weight="bold" color="secondary" numberOfLines={2}>
            {person.personName}
          </AppText>
        </PressScaleTouchable>
      ))}
    </>
  );
}

export function AccountPickerPillGrid({
  accounts,
  selectedAccountId,
  onSelect,
  peopleGroups,
  people = [],
  onSelectPerson,
  trailingItem,
}: {
  accounts: AccountFields[];
  selectedAccountId?: AccountId;
  onSelect: (id: AccountId) => void;
  peopleGroups?: readonly PersonPickerGroup[];
  people?: readonly PersonPickerGroup[];
  onSelectPerson?: (person: PersonPickerGroup) => void;
  trailingItem?: ReactNode;
}) {
  const { theme } = useTheme();
  const hasSelection = Boolean(selectedAccountId && selectedAccountId !== EMPTY_ACCOUNT_ID);
  return (
    <View style={styles.compactPillGrid}>
      {accounts.map(account => {
        const personLabel = formatPersonPickerLabel(account, peopleGroups);
        return (
          <AccountPickerPill
            key={account.id}
            item={account}
            displayLabel={personLabel}
            toneColor={personLabel ? theme.transfer : undefined}
            isSelected={
              hasSelection && isPersonPickerSelection(account.id, selectedAccountId, peopleGroups)
            }
            onSelectId={onSelect}
          />
        );
      })}
      {onSelectPerson && <PersonPickerPills people={people} onSelectPerson={onSelectPerson} />}
      {trailingItem}
    </View>
  );
}

export function AccountPickerRecycledList({
  sections,
  collapsedSections,
  selectedAccountId,
  onSelect,
  toggleSection,
  peopleGroups,
  peopleWithoutEligibleAccounts,
  onSelectPerson,
  onCreatePersonRequest,
}: {
  sections: AccountPickerSections;
  collapsedSections: ReadonlySet<string>;
  selectedAccountId?: AccountId;
  onSelect: (id: AccountId) => void;
  toggleSection: (key: string) => void;
  peopleGroups?: readonly PersonPickerGroup[];
  peopleWithoutEligibleAccounts: readonly PersonPickerGroup[];
  onSelectPerson: (person: PersonPickerGroup) => void;
  onCreatePersonRequest?: () => void;
}) {
  const rows = useMemo(
    () => buildAccountPickerRows(sections, collapsedSections, peopleWithoutEligibleAccounts),
    [sections, collapsedSections, peopleWithoutEligibleAccounts],
  );
  const renderItem = useCallback(
    ({ item }: { item: AccountPickerListItem }) =>
      item.kind === 'accounts' ? (
        <AccountPickerPillGrid
          accounts={item.accounts}
          selectedAccountId={selectedAccountId}
          onSelect={onSelect}
          peopleGroups={peopleGroups}
          people={item.people}
          onSelectPerson={onSelectPerson}
        />
      ) : (
        <AccountPickerSection
          section={item.section}
          index={item.sectionIndex}
          collapsed={item.collapsed}
          toggleSection={toggleSection}
          onCreatePersonRequest={item.section.key === 'people' ? onCreatePersonRequest : undefined}
          peopleWithoutEligibleAccounts={
            item.section.key === 'people' ? peopleWithoutEligibleAccounts : undefined
          }
        />
      ),
    [
      onSelect,
      selectedAccountId,
      toggleSection,
      peopleGroups,
      onCreatePersonRequest,
      peopleWithoutEligibleAccounts,
      onSelectPerson,
    ],
  );

  return (
    <FlashList
      data={rows}
      renderItem={renderItem}
      keyExtractor={item => item.key}
      getItemType={item => item.kind}
      extraData={selectedAccountId}
      maintainVisibleContentPosition={{ disabled: true }}
      nestedScrollEnabled
      keyboardShouldPersistTaps="always"
      style={{ height: MAX_LIST_HEIGHT }}
      testID="journal-account-folder-list"
    />
  );
}
