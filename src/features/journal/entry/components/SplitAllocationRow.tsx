import type { CreateAccountIntent } from '@/src/components/account-selection';
import type { PersonPickerGroup } from '@/src/components/account-selection/personAccountGrouping';
import { AppIcon, AppInput, PressScaleTouchable, SwipeToRemove } from '@/src/components/core';
import { CalculatorAmountInput } from '@/src/components/forms/CalculatorAmountInput';
import { CURRENCY_SYMBOLS } from '@/src/constants/currency-definitions';
import { Size, Spacing, Typography } from '@/src/constants/design-tokens';
import type { PersonAccountRole } from '@/src/domain/people';
import type { RowFx } from '@/src/features/journal/entry/hooks/workplaceRowFx';
import type { SplitRowState } from '@/src/services/journal/splitJournalHelpers';
import type { AccountRole } from '@/src/types/domainJournal';
import type { AccountType } from '@/src/types/enums';
import { Icon, type IconName } from '@/src/types/domainIcons';
import type { AccountFields } from '@/src/types/plainDtos';
import { useTheme } from '@/src/hooks/use-theme';
import { useCallback } from 'react';
import { StyleSheet, View } from 'react-native';
import { AccountPickerField } from './AccountPickerField';

export interface SplitAllocationRowProps {
  allAccounts: AccountFields[];
  allocationAccounts: AccountFields[];
  canRemove: boolean;
  emptyPrompt: string;
  fx: RowFx;
  isExpanded: boolean;
  label: string;
  /** Defaults to the split allocation row (a destination leg). */
  role?: AccountRole;
  /** Prefix for row test IDs. Defaults to the split row ids. */
  testIDPrefix?: string;
  onChangeAmount: (amount: string) => void;
  notes?: string;
  notesPlaceholder?: string;
  onChangeNotes?: (notes: string) => void;
  onConvertedAmountChange: (amount: string) => void;
  onCreateAccountRequest: (role: AccountRole, intent: CreateAccountIntent) => void;
  peopleGroups?: readonly PersonPickerGroup[];
  personAccountRole?: PersonAccountRole;
  personAccountType?: AccountType;
  onCreatePersonRequest?: () => void;
  onRemove: () => void;
  onMove?: () => void;
  moveLabel?: string;
  moveIcon?: IconName;
  onResetToApiRate: () => void;
  onSelectAccount: (accountId: SplitRowState['accountId']) => void;
  onToggle: () => void;
  removeLabel: string;
  row: SplitRowState;
}

export function formatAmountPlaceholder(precision: number): string {
  return precision > 0 ? `0.${'0'.repeat(precision)}` : '0';
}

export function SplitAllocationRow({
  allAccounts,
  allocationAccounts,
  canRemove,
  emptyPrompt,
  fx,
  isExpanded,
  label,
  role = 'destination',
  testIDPrefix = 'split',
  onChangeAmount,
  notes,
  notesPlaceholder,
  onChangeNotes,
  onConvertedAmountChange,
  onCreateAccountRequest,
  peopleGroups,
  personAccountRole,
  personAccountType,
  onCreatePersonRequest,
  onRemove,
  onMove,
  moveLabel,
  moveIcon = Icon.ArrowDown,
  onResetToApiRate,
  onSelectAccount,
  onToggle,
  removeLabel,
  row,
}: SplitAllocationRowProps) {
  const { theme, fonts } = useTheme();
  const category =
    allocationAccounts.find(account => account.id === row.accountId) ??
    allAccounts.find(account => account.id === row.accountId);
  const { pair, inputAmount, inputCurrency, inputPrecision, rowPrecision } = fx;

  const handleAccessibilityAction = useCallback(
    (event: { nativeEvent: { actionName: string } }) => {
      if (canRemove && event.nativeEvent.actionName === 'delete') onRemove();
    },
    [canRemove, onRemove],
  );

  const content = (
    <View
      testID={`${testIDPrefix}-allocation-row-${row.id}`}
      accessibilityActions={canRemove ? [{ name: 'delete', label: removeLabel }] : undefined}
      onAccessibilityAction={handleAccessibilityAction}
    >
      <AccountPickerField
        account={category}
        accounts={allocationAccounts}
        allAccounts={allAccounts}
        containerStyle={styles.categoryPicker}
        displayMode="compact"
        emptyPrompt={emptyPrompt}
        exchangeRate={{
          pair,
          precision: rowPrecision,
          onConvertedAmountChange,
          onResetToApiRate,
          testIDPrefix: `${testIDPrefix}-fx-${row.id}`,
        }}
        isExpanded={isExpanded}
        label={label}
        onCreateAccountRequest={onCreateAccountRequest}
        peopleGroups={peopleGroups}
        personAccountRole={personAccountRole}
        personAccountType={personAccountType}
        onCreatePersonRequest={onCreatePersonRequest}
        onSelect={onSelectAccount}
        onToggle={onToggle}
        role={role}
        testIDPrefix={`${testIDPrefix}-category-picker-${row.id}`}
        trailing={
          <View style={styles.trailing}>
            <CalculatorAmountInput
              variant="compact"
              value={inputAmount}
              onChangeText={onChangeAmount}
              currency={inputCurrency}
              currencySymbol={CURRENCY_SYMBOLS[inputCurrency] || inputCurrency}
              precision={inputPrecision}
              placeholder={formatAmountPlaceholder(inputPrecision)}
              containerStyle={allocationAmountStyles.container}
              inputStyle={[
                allocationAmountStyles.text,
                { color: theme.text, fontFamily: (fonts.numeric ?? fonts).semibold },
              ]}
              testID={`${testIDPrefix}-amount-input-${row.id}`}
            />
            {onMove ? (
              <PressScaleTouchable
                onPress={onMove}
                accessibilityRole="button"
                accessibilityLabel={moveLabel}
                style={styles.moveButton}
                testID={`${testIDPrefix}-move-${row.id}`}
              >
                <AppIcon name={moveIcon} size={Size.iconXs} color={theme.textSecondary} />
              </PressScaleTouchable>
            ) : canRemove ? (
              <PressScaleTouchable
                onPress={onRemove}
                accessibilityRole="button"
                accessibilityLabel={removeLabel}
                style={styles.moveButton}
                testID={`${testIDPrefix}-remove-${row.id}`}
                hitSlop={{
                  top: Spacing.sm,
                  bottom: Spacing.sm,
                  left: Spacing.sm,
                  right: Spacing.sm,
                }}
              >
                <AppIcon name={Icon.Close} size={Size.iconXs} color={theme.textTertiary} />
              </PressScaleTouchable>
            ) : null}
          </View>
        }
      />
      {onChangeNotes ? (
        <AppInput
          value={notes ?? ''}
          onChangeText={onChangeNotes}
          placeholder={notesPlaceholder}
          variant="minimal"
          paddingHorizontal="md"
          paddingBottom="xs"
          inputStyle={styles.notesInput}
          testID={`${testIDPrefix}-notes-${row.id}`}
        />
      ) : null}
    </View>
  );

  return canRemove ? (
    <SwipeToRemove label={removeLabel} borderRadius="lg" onRemove={onRemove}>
      {content}
    </SwipeToRemove>
  ) : (
    content
  );
}

const styles = StyleSheet.create({
  trailing: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
  },
  moveButton: {
    minWidth: Size.buttonSm,
    minHeight: Size.buttonSm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  categoryPicker: {
    marginHorizontal: 0,
  },
  notesInput: {
    minHeight: 0,
    paddingVertical: 2,
    fontSize: Typography.sizes.sm,
  },
});

export const allocationAmountStyles = StyleSheet.create({
  container: {
    flex: 1,
    minWidth: 0,
    width: 0,
    alignSelf: 'stretch',
  },
  text: {
    minWidth: 0,
    flexShrink: 1,
    fontSize: Typography.sizes.base,
    textAlign: 'right',
    paddingHorizontal: 0,
  },
});
