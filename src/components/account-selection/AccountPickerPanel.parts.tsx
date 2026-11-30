import { AccountCategoryPill } from '@/src/components/accounts/AccountCategoryPill';
import type { CreateAccountIntent } from './AccountPickerList';
import { getAccountIcon } from '@/src/utils/accountIcon';
import { AppIcon, AppText, Icon, PressScaleTouchable } from '@/src/components/core';
import { AppConfig } from '@/src/constants';
import { Opacity, Size, Spacing, Typography } from '@/src/constants/design-tokens';
import { useReducedMotion } from '@/src/hooks/use-reduced-motion';
import { useTheme } from '@/src/hooks/use-theme';
import type { AccountRole } from '@/src/types/domainJournal';
import { EMPTY_ACCOUNT_ID, type AccountId } from '@/src/types/ids';
import type { AccountFields } from '@/src/types/plainDtos';
import { resolveAccountAppearance } from '@/src/design-system/accountPresentation';
import { withOpacity } from '@/src/design-system/colorMath';
import { MotiView } from 'moti';
import { useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import { Platform, ScrollView, type LayoutChangeEvent, View } from 'react-native';
import {
  formatPersonAccountRoleLabel,
  formatPersonPickerLabel,
  type PersonPickerGroup,
} from './personAccountGrouping';
import {
  AccountPickerPillGrid,
  AccountPickerRecycledList,
  AccountPickerSection,
  MAX_LIST_HEIGHT,
} from './AccountPickerRecycledList';
import type { AccountPickerSections } from './accountPickerRows';
import { accountPickerStyles as styles } from './AccountPickerPanel.styles';

export interface AccountPickerNodeProps {
  account?: AccountFields;
  allAccounts?: readonly AccountFields[];
  peopleGroups?: readonly PersonPickerGroup[];
  emptyPrompt: string;
  isExpanded: boolean;
  label: string;
  showLabel?: boolean;
  onLayout?: (event: LayoutChangeEvent) => void;
  onPress: () => void;
  testID?: string;
}

export function AccountPickerNode({
  account,
  allAccounts,
  peopleGroups,
  emptyPrompt,
  isExpanded,
  label,
  showLabel = true,
  onLayout,
  onPress,
  testID,
}: AccountPickerNodeProps) {
  const { theme } = useTheme();
  const reduceMotion = useReducedMotion();
  const appearance = useMemo(
    () =>
      account
        ? resolveAccountAppearance(account, theme)
        : { accentColor: theme.textSecondary, categoryColor: theme.textSecondary },
    [account, theme],
  );
  const personName = account ? formatPersonPickerLabel(account, peopleGroups) : undefined;
  const displayName = personName ?? account?.name;
  const roleLabel =
    personName && account ? formatPersonAccountRoleLabel(account, peopleGroups) : undefined;
  const personGroup = account && peopleGroups?.find(group => group.accountIds.includes(account.id));
  const ambiguous =
    account &&
    roleLabel &&
    personGroup &&
    allAccounts?.some(
      other =>
        other.id !== account.id &&
        personGroup.accountIds.includes(other.id) &&
        formatPersonAccountRoleLabel(other, peopleGroups) === roleLabel,
    );
  const personAccountLabel = ambiguous ? `${roleLabel} · ${account?.name}` : roleLabel;
  const icon = personName ? Icon.User : account ? getAccountIcon(account) : undefined;
  const hasAccount = Boolean(account && account.id !== EMPTY_ACCOUNT_ID);

  return (
    <View style={styles.nodeWrapper} onLayout={onLayout}>
      <PressScaleTouchable
        onPress={onPress}
        style={styles.nodeTouchable}
        surfaceStyle={[
          styles.nodeButton,
          !showLabel && styles.compactNodeButton,
          isExpanded
            ? [
                styles.activeTabButton,
                { backgroundColor: withOpacity(appearance.accentColor, Opacity.shadow) },
              ]
            : [
                styles.standardNodeButton,
                {
                  backgroundColor: withOpacity(theme.surfaceSecondary, Opacity.heavy),
                  borderColor: hasAccount
                    ? withOpacity(appearance.accentColor, Opacity.medium)
                    : withOpacity(theme.border, Opacity.heavy),
                },
              ],
        ]}
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${displayName || 'Unset'}${personAccountLabel ? `, ${personAccountLabel}` : ''}`}
        testID={testID}
      >
        {showLabel && (
          <View style={styles.nodeHeaderRow}>
            <AppText variant="caption" weight="bold" color="tertiary" style={styles.nodeRoleLabel}>
              {label}
            </AppText>
            <MotiView
              animate={{ rotate: isExpanded ? '180deg' : '0deg' }}
              transition={reduceMotion ? { duration: 0 } : { type: 'timing', duration: 200 }}
              testID="account-node-chevron"
            >
              <AppIcon
                name={Icon.ChevronDown}
                size={Size.xxs}
                color={isExpanded ? appearance.accentColor : theme.textTertiary}
              />
            </MotiView>
          </View>
        )}
        <View style={[styles.nodeAccountRow, !showLabel && styles.compactNodeAccountRow]}>
          {hasAccount ? (
            <>
              {!personName && <AccountCategoryPill color={appearance.categoryColor} size="sm" />}
              {icon && <AppIcon name={icon} size={Size.xxs} color={appearance.accentColor} />}
              <View style={styles.nodeAccountDetails}>
                <AppText
                  variant="caption"
                  weight="semibold"
                  numberOfLines={2}
                  style={[styles.nodeAccountText, { color: theme.text }]}
                >
                  {displayName}
                </AppText>
                {personAccountLabel && (
                  <AppText variant="caption" color="secondary" numberOfLines={1}>
                    {personAccountLabel}
                  </AppText>
                )}
              </View>
            </>
          ) : (
            <AppText
              variant="body"
              color="tertiary"
              numberOfLines={1}
              style={styles.nodePlaceholder}
            >
              {emptyPrompt}
            </AppText>
          )}
        </View>
      </PressScaleTouchable>
    </View>
  );
}

export interface AccountPickerDropdownProps {
  selectedAccountId?: AccountId;
  emptyPrompt: string;
  label: string;
  role: AccountRole;
  collapsedSections: Set<string>;
  hasSelectedAccount: boolean;
  hasArchivedAccounts: boolean;
  isExpanded: boolean;
  onClear: () => void;
  onCreateAccountRequest?: (role: AccountRole, intent: CreateAccountIntent) => void;
  peopleGroups?: readonly PersonPickerGroup[];
  peopleWithoutEligibleAccounts: readonly PersonPickerGroup[];
  onSelectPerson: (person: PersonPickerGroup) => void;
  onCreatePersonRequest?: () => void;
  onSelect: (id: AccountId) => void;
  sections: AccountPickerSections;
  setShowArchived: (show: boolean) => void;
  showArchived: boolean;
  testID: string;
  toggleSection: (key: string) => void;
}

export function AccountPickerDropdown({
  selectedAccountId,
  emptyPrompt,
  label,
  role,
  collapsedSections,
  hasSelectedAccount,
  hasArchivedAccounts,
  isExpanded,
  onClear,
  onCreateAccountRequest,
  peopleGroups,
  peopleWithoutEligibleAccounts,
  onSelectPerson,
  onCreatePersonRequest,
  onSelect,
  sections,
  setShowArchived,
  showArchived,
  testID,
  toggleSection,
}: AccountPickerDropdownProps) {
  const { theme } = useTheme();
  const onSelectRef = useRef(onSelect);
  useLayoutEffect(() => {
    onSelectRef.current = onSelect;
  }, [onSelect]);
  const handleAccountPress = useCallback((id: AccountId) => {
    onSelectRef.current(id);
  }, []);
  const showArchiveToggle = hasArchivedAccounts || showArchived;
  const displaySections =
    (onCreatePersonRequest || peopleWithoutEligibleAccounts.length > 0) &&
    !sections.some(section => section.key === 'people')
      ? [...sections, { key: 'people', title: AppConfig.strings.accounts.picker.people, data: [] }]
      : sections;
  const visibleAccountCount = sections.reduce(
    (count, section) => count + (collapsedSections.has(section.key) ? 0 : section.data.length),
    peopleWithoutEligibleAccounts.length,
  );
  return (
    <View
      testID={testID}
      pointerEvents={isExpanded ? 'auto' : 'none'}
      accessibilityElementsHidden={!isExpanded}
      importantForAccessibility={isExpanded ? 'yes' : 'no-hide-descendants'}
      style={styles.dropdownBody}
    >
      <View
        style={[
          styles.utilityBar,
          { borderBottomColor: withOpacity(theme.border, Opacity.active) },
        ]}
      >
        <AppText variant="caption" weight="bold" color="tertiary" style={styles.utilityTitle}>
          {label.toUpperCase()}
        </AppText>
        <View style={styles.utilityActions}>
          {hasSelectedAccount && (
            <PressScaleTouchable
              onPress={onClear}
              surfaceStyle={[
                styles.clearPillButton,
                {
                  borderColor: withOpacity(theme.border, Opacity.heavy),
                  backgroundColor: 'transparent',
                },
              ]}
              accessibilityRole="button"
              accessibilityLabel="Clear selected account"
              testID="clear-selected-account-button"
              hitSlop={{ top: Spacing.sm, bottom: Spacing.sm, left: Spacing.sm, right: Spacing.sm }}
            >
              <AppIcon name={Icon.Close} size={Size.iconXs} color={theme.textTertiary} />
              <AppText
                variant="caption"
                weight="semibold"
                style={{ fontSize: Typography.sizes.xs, color: theme.textTertiary }}
              >
                Clear
              </AppText>
            </PressScaleTouchable>
          )}
          {showArchiveToggle && (
            <PressScaleTouchable
              onPress={() => setShowArchived(!showArchived)}
              surfaceStyle={[
                styles.archivePillButton,
                {
                  borderColor: showArchived
                    ? theme.primary
                    : withOpacity(theme.border, Opacity.heavy),
                  backgroundColor: showArchived
                    ? withOpacity(theme.primary, Opacity.soft)
                    : 'transparent',
                },
              ]}
              accessibilityRole="button"
              accessibilityLabel={
                showArchived
                  ? AppConfig.strings.accounts.archive.hideArchived
                  : AppConfig.strings.accounts.archive.showArchived
              }
              testID="show-archived-button"
              hitSlop={{ top: Spacing.sm, bottom: Spacing.sm, left: Spacing.sm, right: Spacing.sm }}
            >
              <AppIcon
                name={Icon.Archive}
                size={Size.iconXs}
                color={showArchived ? theme.primary : theme.textTertiary}
              />
              <AppText
                variant="caption"
                weight="semibold"
                style={{
                  fontSize: Typography.sizes.xs,
                  color: showArchived ? theme.primary : theme.textTertiary,
                }}
              >
                {showArchived
                  ? AppConfig.strings.accounts.archive.hideArchived
                  : AppConfig.strings.accounts.archive.showArchived}
              </AppText>
            </PressScaleTouchable>
          )}
          {onCreateAccountRequest && (
            <PressScaleTouchable
              onPress={() => onCreateAccountRequest(role, { suggestedName: '' })}
              surfaceStyle={[
                styles.headerPlusButton,
                {
                  borderColor: withOpacity(theme.primary, Opacity.heavy),
                  backgroundColor: withOpacity(theme.primary, Opacity.hover),
                },
              ]}
              accessibilityRole="button"
              accessibilityLabel="Create account"
              testID="header-create-account-button"
              hitSlop={{ top: Spacing.sm, bottom: Spacing.sm, left: Spacing.sm, right: Spacing.sm }}
            >
              <AppIcon name={Icon.Plus} size={Size.xs} color={theme.primary} />
            </PressScaleTouchable>
          )}
        </View>
      </View>

      {sections.length === 0 && peopleWithoutEligibleAccounts.length === 0 && (
        <View style={[styles.emptyContainer, { borderColor: theme.border }]}>
          <AppText variant="body" color="secondary">
            {emptyPrompt}
          </AppText>
        </View>
      )}
      {displaySections.length > 0 && (Platform.OS !== 'web' && visibleAccountCount > 32 ? (
        <AccountPickerRecycledList
          sections={displaySections}
          collapsedSections={collapsedSections}
          selectedAccountId={selectedAccountId}
          onSelect={handleAccountPress}
          toggleSection={toggleSection}
          peopleGroups={peopleGroups}
          peopleWithoutEligibleAccounts={peopleWithoutEligibleAccounts}
          onSelectPerson={onSelectPerson}
          onCreatePersonRequest={onCreatePersonRequest}
        />
      ) : (
        <ScrollView
          style={{ maxHeight: MAX_LIST_HEIGHT }}
          nestedScrollEnabled
          keyboardShouldPersistTaps="always"
        >
          {displaySections.map((section, index) => {
            const isSectionCollapsed = collapsedSections.has(section.key);
            return (
              <AccountPickerSection
                key={section.key}
                section={section}
                index={index}
                collapsed={isSectionCollapsed}
                toggleSection={toggleSection}
                onCreatePersonRequest={section.key === 'people' ? onCreatePersonRequest : undefined}
                peopleWithoutEligibleAccounts={
                  section.key === 'people' ? peopleWithoutEligibleAccounts : undefined
                }
              >
                {!isSectionCollapsed && (
                  <AccountPickerPillGrid
                    accounts={section.data}
                    selectedAccountId={selectedAccountId}
                    onSelect={handleAccountPress}
                    peopleGroups={peopleGroups}
                    people={section.key === 'people' ? peopleWithoutEligibleAccounts : undefined}
                    onSelectPerson={onSelectPerson}
                  />
                )}
              </AccountPickerSection>
            );
          })}
        </ScrollView>
      ))}
    </View>
  );
}
