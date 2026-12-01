import { KeyboardAwareScrollView } from '@/src/design-system/KeyboardAwareScrollView';
import { type CreateAccountIntent } from '@/src/components/account-selection';
import { TransferOpenItemsCard } from '@/src/features/journal/entry/components/TransferOpenItemsCard';
import { useTransferOpenItems } from '@/src/features/journal/entry/hooks/useTransferOpenItems';
import type { AccountId, OpenItemId, PersonId, WorkplaceId } from '@/src/types/ids';
import type { PersonPickerGroup } from '@/src/components/account-selection/personAccountGrouping';
import { Size, Spacing } from '@/src/constants/design-tokens';
import { classifyPersonDebtPosting } from '@/src/domain/people';
import { showErrorAlert } from '@/src/services/feedback/alerts';
import { useCurrencyPrecision } from '@/src/hooks/use-currencies';
import { formatRoundedAmount } from '@/src/domain/money/money';
import { parseSimpleAmountInput } from '@/src/services/journal/simpleJournalHelpers';
import { asPersonId } from '@/src/types/ids';
import { JournalStatus, TransactionType } from '@/src/types/enums';
import type { useSimpleJournalEditor } from '@/src/features/journal/entry/hooks/useSimpleJournalEditor';
import { usePersonRepayableToggle } from '@/src/features/journal/entry/hooks/usePersonRepayableToggle';
import { EntryTransactionCard } from './EntryTransactionCard';
import type { JournalMetaCardProps } from './JournalMetaCard';
import { PersonRepayableChoice } from './PersonRepayableChoice';
import { useSimpleFormExpansion, type AccountFlowHandle } from './useSimpleFormExpansion';
import type { AccountRole } from '@/src/types/domainJournal';
import type { AccountFields } from '@/src/types/plainDtos';
import React, { type RefObject, useCallback, useEffect, useRef } from 'react';
import { StyleSheet, type TextInput } from 'react-native';

export interface SimpleFormProps {
  editor: ReturnType<typeof useSimpleJournalEditor>;
  accentColor: string;
  precision?: number;
  meta: JournalMetaCardProps;
  peopleGroups?: readonly PersonPickerGroup[];
  onScrollBeginDrag?: () => void;
  onCreateAccountRequest?: (role: AccountRole, intent: CreateAccountIntent) => void;
  autoFocusAmount?: boolean;
  autopilotFirstRole?: AccountRole;
  onCalculatorDone?: () => void;
  accountFlowRef?: RefObject<AccountFlowHandle | null>;
  workplaceId?: WorkplaceId;
  workplaceCurrency?: string;
  initialOpenItemId?: OpenItemId;
  onCreatePersonRequest?: () => void;
  onTransferOpenItemPlanChange?: (
    plan: {
      personId: PersonId;
      targetAccountId: AccountId;
      allocationMode: 'fifo' | 'pick';
      allocations: readonly { openItemId: OpenItemId; amount: number }[];
    } | null,
  ) => void;
}

export const SimpleForm = React.memo(function SimpleForm({
  editor,
  accentColor,
  precision = 2,
  meta,
  peopleGroups,
  onScrollBeginDrag,
  onCreateAccountRequest,
  autoFocusAmount = false,
  autopilotFirstRole,
  onCalculatorDone,
  accountFlowRef,
  workplaceId,
  workplaceCurrency,
  initialOpenItemId,
  onCreatePersonRequest,
  onTransferOpenItemPlanChange,
}: SimpleFormProps) {
  const amountInputRef = useRef<TextInput>(null);
  const sourceSection = editor.accountSections.find(section => section.role === 'source');
  const destinationSection = editor.accountSections.find(section => section.role === 'destination');
  const handleSelectSourceAccount = useCallback(
    (id: Parameters<NonNullable<typeof sourceSection>['onSelect']>[0]) =>
      sourceSection?.onSelect(id),
    [sourceSection],
  );
  const handleSelectDestinationAccount = useCallback(
    (id: Parameters<NonNullable<typeof destinationSection>['onSelect']>[0]) =>
      destinationSection?.onSelect(id),
    [destinationSection],
  );
  const {
    expansionPosition,
    handleSelectDestination,
    handleSelectSource,
    handleToggleExpansion,
    startAutopilotAccountFlow,
  } = useSimpleFormExpansion({
    type: editor.type,
    sourceId: editor.sourceId,
    destinationId: editor.destinationId,
    autopilotFirstRole,
    onSelectSource: handleSelectSourceAccount,
    onSelectDestination: handleSelectDestinationAccount,
  });

  useEffect(() => {
    if (!accountFlowRef) return;
    accountFlowRef.current = {
      start: startAutopilotAccountFlow,
      focusAmount: () => amountInputRef.current?.focus(),
    };
    return () => {
      accountFlowRef.current = null;
    };
  }, [accountFlowRef, startAutopilotAccountFlow]);

  const { setDestinationId, setSourceId } = editor;
  const sourcePersonAccount = editor.sourceId
    ? editor.allAccounts.find(account => account.id === editor.sourceId)
    : undefined;
  const destPersonAccount = editor.destinationId
    ? editor.allAccounts.find(account => account.id === editor.destinationId)
    : undefined;
  const handleResolvedSourcePerson = useCallback(
    (account: AccountFields) => setSourceId(account.id, account),
    [setSourceId],
  );
  const handleResolvedDestPerson = useCallback(
    (account: AccountFields) => setDestinationId(account.id, account),
    [setDestinationId],
  );
  const sourceRepayable = usePersonRepayableToggle({
    flow: 'inflow',
    enabled: editor.type === 'expense' || editor.type === 'income',
    accountId: editor.sourceId,
    account: sourcePersonAccount,
    peopleGroups,
    workplaceId,
    fallbackCurrency: workplaceCurrency,
    onResolvedAccount: handleResolvedSourcePerson,
  });
  const destRepayable = usePersonRepayableToggle({
    flow: 'outflow',
    enabled: editor.type === 'expense',
    accountId: editor.destinationId,
    account: destPersonAccount,
    peopleGroups,
    workplaceId,
    fallbackCurrency: workplaceCurrency,
    onResolvedAccount: handleResolvedDestPerson,
  });
  const reducingTarget =
    editor.type === 'transfer' && editor.savedStatus !== JournalStatus.POSTED
      ? [
          { id: editor.destinationId, direction: TransactionType.DEBIT },
          { id: editor.sourceId, direction: TransactionType.CREDIT },
        ].flatMap(({ id, direction }) => {
          const account = editor.allAccounts.find(row => row.id === id);
          const group = peopleGroups?.find(row => row.accountIds.includes(id));
          return account &&
            group &&
            classifyPersonDebtPosting({
              accountType: account.accountType,
              transactionType: direction,
            }) === 'reducing'
            ? [{ account, group, direction }]
            : [];
        })[0]
      : undefined;
  const reducingAccountId = reducingTarget?.account.id;
  const reducingPersonId = reducingTarget ? asPersonId(reducingTarget.group.personId) : undefined;
  const reducingCurrency = reducingTarget?.account.currencyCode;
  const { precision: repaymentPrecision } = useCurrencyPrecision(reducingCurrency);
  const isConvertedDestination = Boolean(
    reducingTarget?.direction === TransactionType.DEBIT && editor.isCrossCurrency,
  );
  const reductionAmount = isConvertedDestination
    ? (editor.fxPair.convertedAmount ?? 0)
    : parseSimpleAmountInput(editor.amount);
  const transferOpenItems = useTransferOpenItems({
    workplaceId,
    personId: reducingPersonId,
    accountId: reducingAccountId,
    initialOpenItemId,
    transferAmount: reductionAmount,
    precision: repaymentPrecision,
  });
  const { allocationMode, selectedAllocations, isLoading, error, unresolvedInitialSelection } =
    transferOpenItems;
  useEffect(() => {
    if (
      !reducingAccountId ||
      !reducingPersonId ||
      !workplaceId ||
      isLoading ||
      error ||
      unresolvedInitialSelection
    ) {
      onTransferOpenItemPlanChange?.(null);
    } else {
      onTransferOpenItemPlanChange?.({
        personId: reducingPersonId,
        targetAccountId: reducingAccountId,
        allocationMode,
        allocations: selectedAllocations,
      });
    }
    return () => onTransferOpenItemPlanChange?.(null);
  }, [
    allocationMode,
    error,
    isLoading,
    onTransferOpenItemPlanChange,
    reducingAccountId,
    reducingPersonId,
    selectedAllocations,
    unresolvedInitialSelection,
    workplaceId,
  ]);

  return (
    <KeyboardAwareScrollView
      style={styles.scrollView}
      contentContainerStyle={styles.scrollContent}
      keyboardShouldPersistTaps="handled"
      onScrollBeginDrag={onScrollBeginDrag}
      scrollEventThrottle={16}
      testID="simple-entry-scroll-view"
    >
      <EntryTransactionCard
        density="hero"
        meta={meta}
        type={editor.type}
        onChangeType={editor.setType}
        accentColor={accentColor}
        amount={editor.amount}
        onChangeAmount={editor.setAmount}
        currency={editor.displayCurrency}
        precision={precision}
        autoFocusAmount={autoFocusAmount}
        amountInputRef={amountInputRef}
        onCalculatorDone={onCalculatorDone}
        pair={editor.fxPair}
        onManualBaseRateChange={editor.setManualBaseRate}
        onConvertedAmountChange={editor.setConvertedAmount}
        onResetToApiRate={editor.resetToApiRate}
        accountSections={editor.accountSections}
        accounts={editor.allAccounts}
        peopleGroups={peopleGroups}
        sourceId={editor.sourceId}
        destinationId={editor.destinationId}
        expansionPosition={expansionPosition}
        onToggleExpansion={handleToggleExpansion}
        onSelectSource={handleSelectSource}
        onSelectDestination={handleSelectDestination}
        onSwapAccounts={editor.swapAccounts}
        onCreateAccountRequest={onCreateAccountRequest}
        onCreatePersonRequest={onCreatePersonRequest}
        exchangeRateContainerStyle={styles.fxCardSpacing}
      />
      {reducingCurrency && transferOpenItems.openItems.length > 0 && (
        <TransferOpenItemsCard
          items={transferOpenItems.openItems}
          totalOpenRemainder={transferOpenItems.totalOpenRemainder}
          currencyCode={reducingCurrency}
          precision={repaymentPrecision}
          quickFillChips={transferOpenItems.quickFillChips}
          allocationMode={transferOpenItems.allocationMode}
          onAllocationModeChange={transferOpenItems.setAllocationMode}
          selectedItemIds={transferOpenItems.selectedItemIds}
          onToggleItem={transferOpenItems.toggleItem}
          onSelectOnlyItem={transferOpenItems.selectOnlyItem}
          onQuickFillAmount={val => {
            const amount = parseSimpleAmountInput(val);
            if (isConvertedDestination) {
              if (!editor.setRepaymentDestinationAmount(amount)) {
                showErrorAlert('Enter the exchange rate before filling a repayment amount');
                return;
              }
            } else {
              editor.setAmount(formatRoundedAmount(amount, precision));
            }
          }}
          activeAmount={reductionAmount}
        />
      )}
      {sourceRepayable.visible && (
        <PersonRepayableChoice
          flow="inflow"
          personName={sourceRepayable.personName}
          repayable={sourceRepayable.repayable}
          onChange={sourceRepayable.onChange}
          testID={
            destRepayable.visible ? 'person-repayable-choice-source' : 'person-repayable-choice'
          }
          toggleTestID={
            destRepayable.visible ? 'person-repayable-toggle-source' : 'person-repayable-toggle'
          }
        />
      )}
      {destRepayable.visible && (
        <PersonRepayableChoice
          flow="outflow"
          personName={destRepayable.personName}
          repayable={destRepayable.repayable}
          onChange={destRepayable.onChange}
        />
      )}
    </KeyboardAwareScrollView>
  );
});

const styles = StyleSheet.create({
  scrollView: { flex: 1 },
  scrollContent: {
    flexGrow: 1,
    paddingBottom: Spacing.xxxxl + Size.xxl,
  },
  fxCardSpacing: {
    marginTop: Spacing.none,
  },
});
