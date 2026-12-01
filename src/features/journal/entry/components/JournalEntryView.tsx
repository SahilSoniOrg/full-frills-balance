import { AccountPickerModal } from '@/src/components/account-selection';
import {
  AppIcon,
  AppText,
  EmptyStateView,
  Icon,
  LoadingView,
  PressScaleTouchable,
} from '@/src/components/core';
import { ScreenWithChrome, type ScreenNavChrome } from '@/src/components/layout';
import { AppConfig } from '@/src/constants';
import { Shape, Size, Spacing } from '@/src/constants/design-tokens';
import { Page } from '@/src/design-system';
import { JournalEntryShell } from '@/src/features/journal/entry/hooks/useJournalEntryShell';
import { JOURNAL_ENTRY_MODE_OPTIONS } from '@/src/features/journal/entry/journalEntryMode';
import {
  isJournalEntrySubmitDisabled,
  resolveJournalEntryValidationHint,
  resolveMissingFieldTarget,
  resolveJournalEntrySubmitLabel,
  type JournalEntryScreenMode,
  offersPlannedChoice,
} from '@/src/features/journal/entry/journalEntryPresentation';
import type { JournalSuggestion } from '@/src/types/journalSuggestions';
import { AdvancedModePanel } from '@/src/features/journal/entry/modes/advanced/AdvancedModePanel';
import { BatchModePanel } from '@/src/features/journal/entry/modes/batch/BatchModePanel';
import { SimpleModePanel } from '@/src/features/journal/entry/modes/simple/SimpleModePanel';
import { SplitModePanel } from '@/src/features/journal/entry/modes/split/SplitModePanel';
import { useTheme } from '@/src/hooks/use-theme';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { useCallback, useMemo, useRef, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { JournalEntryModeInfoModal } from './JournalEntryModeInfoModal';
import { JournalEntryModePickerModal } from './JournalEntryModePickerModal';
import { JournalEntrySubmitBar } from './JournalEntrySubmitBar';
import { JournalEntryInboxSource } from './JournalEntryInboxSource';
import { JournalMetaCard, type JournalMetaCardProps } from './JournalMetaCard';
import type { AccountFlowHandle, AutopilotAppliedAccount } from './useSimpleFormExpansion';

export function JournalEntryView(props: JournalEntryShell) {
  const { theme } = useTheme();
  const [helpMode, setHelpMode] = useState<JournalEntryScreenMode | null>(null);
  const notesAdded =
    props.editor.notes.trim() !== '' || props.editor.lines.some(line => line.notes.trim() !== '');
  const [notesVisibility, setNotesVisibility] = useState<{
    open: boolean;
    whenNotesAdded: boolean;
  } | null>(null);
  const showEntryNotes = notesVisibility
    ? notesAdded && !notesVisibility.whenNotesAdded
      ? true
      : notesVisibility.open
    : notesAdded;
  const setShowEntryNotes = useCallback(
    (visible: boolean) => {
      setNotesVisibility({ open: visible, whenNotesAdded: notesAdded });
    },
    [notesAdded],
  );
  const [isVoiceModalVisible, setIsVoiceModalVisible] = useState(false);
  const openVoiceModal = useCallback(() => setIsVoiceModalVisible(true), []);
  const [isModePickerVisible, setIsModePickerVisible] = useState(false);
  const descriptionInputRef = useRef<TextInput>(null);
  const isInteractingWithSuggestionsRef = useRef(false);
  const onSuggestionInteractionChange = useCallback((interacting: boolean) => {
    isInteractingWithSuggestionsRef.current = interacting;
  }, []);
  const accountFlowRef = useRef<AccountFlowHandle | null>(null);

  const [hideSuggestions, setHideSuggestions] = useState(false);
  const { editor, loadSuggestions, onSelectSuggestion: applySuggestion } = props;
  const isSubmitting = editor.isSubmitting;
  const isBatchMode = props.activeMode === 'batch';
  const offersPlanned = offersPlannedChoice({
    activeMode: props.activeMode,
    isEdit: editor.isEdit,
    savedStatus: editor.savedStatus,
    journalDate: editor.journalDate,
    journalTime: editor.journalTime,
  });
  const savesAsPlanned = offersPlanned && editor.plannedMode !== 'post';
  const submitLabel = resolveJournalEntrySubmitLabel({
    activeMode: props.activeMode,
    simpleType: editor.transactionType,
    isEdit: editor.isEdit,
    isSubmitting,
  });
  const validation = {
    activeMode: props.activeMode,
    simpleType: editor.transactionType,
    validationIssues: props.validationIssues,
    splitValidation: props.splitValidation,
  };
  const isSubmitDisabled = isJournalEntrySubmitDisabled(validation);
  const missingRequirementHint = isSubmitDisabled
    ? resolveJournalEntryValidationHint(validation)
    : null;
  const focusMissingField = () => {
    const target = resolveMissingFieldTarget(validation.validationIssues);
    if (target === 'amount') accountFlowRef.current?.focusAmount?.();
    else accountFlowRef.current?.start(undefined, target);
  };
  const batchSubmitDisabled = !props.batchEditor.isValid || props.batchEditor.isSubmitting;
  const onPresentationScrollBeginDrag = useCallback(() => setHideSuggestions(true), []);
  const onDescriptionFocus = useCallback(() => {
    setHideSuggestions(false);
    loadSuggestions();
  }, [loadSuggestions]);
  const setDescription = useCallback(
    (desc: string) => {
      setHideSuggestions(false);
      loadSuggestions();
      editor.setDescription(desc);
    },
    [editor, loadSuggestions],
  );
  const onSelectSuggestion = useCallback(
    (suggestion: JournalSuggestion) => {
      setHideSuggestions(false);
      return applySuggestion(suggestion);
    },
    [applySuggestion],
  );
  const dismissDescriptionOnScroll = useCallback(() => {
    if (isInteractingWithSuggestionsRef.current) return;
    descriptionInputRef.current?.blur();
    onPresentationScrollBeginDrag();
  }, [onPresentationScrollBeginDrag]);
  const dismissDescriptionOnOutsideTouch = useCallback(() => {
    if (isInteractingWithSuggestionsRef.current) return;
    descriptionInputRef.current?.blur();
  }, []);

  const focusDescription = useCallback(() => {
    setTimeout(() => descriptionInputRef.current?.focus(), 0);
  }, []);

  const startGuidedAccountFlow = useCallback(
    (applied?: AutopilotAppliedAccount) => {
      if (props.activeMode !== 'basic') return;
      accountFlowRef.current?.start(applied);
    },
    [props.activeMode],
  );

  const handleSelectSuggestion = useCallback(
    (suggestion: Parameters<typeof onSelectSuggestion>[0]) => {
      const applied = onSelectSuggestion(suggestion);
      if (
        props.activeMode === 'basic' &&
        suggestion.route.sources.length === 1 &&
        suggestion.route.destinations.length === 1
      ) {
        return;
      }
      startGuidedAccountFlow(applied);
    },
    [onSelectSuggestion, props.activeMode, startGuidedAccountFlow],
  );

  const {
    isLoading,
    loadState,
    headerTitle,
    activeMode,
    onToggleMode,
    accounts,
    workplaceId,
    workplaceCurrency,
    guidedAutopilot,
    onSelectAccountRequest,
    showAccountPicker,
    accountPickerTitle,
    isSplitModeDisabled,
    selectableAccounts,
    selectedAccountId,
    onAccountSelected,
    onCloseAccountPicker,
    onAccountPickerDismiss,
    onCreateAccountRequest,
    onCreateAccountForTarget,
    suggestions,
    suggestionState,
    showEditBanner,
    editBannerText,
    saveSuccessPulse,
    onClose,
  } = props;

  const currentModeOption =
    JOURNAL_ENTRY_MODE_OPTIONS.find(opt => opt.id === activeMode) || JOURNAL_ENTRY_MODE_OPTIONS[0];
  const valuationCurrency = editor.valuationCurrency;
  const {
    people,
    peopleGroups,
    peopleLoading,
    initialPersonId,
    initialOpenItemId,
    onQuickAddPerson,
    onTransferOpenItemPlanChange,
  } = props;
  const openPersonCreation = useCallback(() => {
    if (showAccountPicker) onCloseAccountPicker();
    AppNavigation.toPersonCreation(workplaceId);
  }, [onCloseAccountPicker, showAccountPicker, workplaceId]);
  const journalMetaProps = useMemo<JournalMetaCardProps>(
    () => ({
      description: editor.description,
      setDescription,
      date: editor.journalDate,
      setDate: editor.setJournalDate,
      time: editor.journalTime,
      setTime: editor.setJournalTime,
      notes: editor.notes,
      setNotes: editor.setNotes,
      notesAdded,
      showNotes: showEntryNotes,
      onNotesVisibilityChange: setShowEntryNotes,
      suggestions,
      suggestionState,
      onSelectSuggestion: handleSelectSuggestion,
      activeTabType: activeMode === 'basic' ? editor.transactionType : undefined,
      accounts,
      onDescriptionFocus,
      hideSuggestions,
      onSuggestionInteractionChange,
      onVoiceInputPress: activeMode === 'basic' ? openVoiceModal : undefined,
      showBanner: showEditBanner,
      bannerText: editBannerText,
      onDescriptionSubmitEditing: activeMode === 'basic' ? startGuidedAccountFlow : undefined,
      descriptionInputRef,
    }),
    [
      accounts,
      activeMode,
      editBannerText,
      editor.description,
      editor.journalDate,
      editor.journalTime,
      editor.notes,
      editor.setJournalDate,
      editor.setJournalTime,
      editor.setNotes,
      editor.transactionType,
      handleSelectSuggestion,
      hideSuggestions,
      notesAdded,
      onDescriptionFocus,
      onSuggestionInteractionChange,
      openVoiceModal,
      setDescription,
      setShowEntryNotes,
      showEditBanner,
      showEntryNotes,
      startGuidedAccountFlow,
      suggestionState,
      suggestions,
    ],
  );

  if (isLoading || loadState === 'not_found' || loadState === 'error') {
    const statusChrome: ScreenNavChrome = {
      kind: 'nav',
      screenTitle: headerTitle,
      onBack: onClose,
    };
    return (
      <ScreenWithChrome chrome={statusChrome}>
        {isLoading ? (
          <LoadingView loading />
        ) : (
          <EmptyStateView
            title={
              loadState === 'not_found' ? 'Transaction not found' : 'Unable to load transaction'
            }
            subtitle="The transaction could not be loaded. Go back and try again."
            icon={Icon.Error}
            primaryActionLabel={AppConfig.strings.common.goBack}
            onPrimaryAction={onClose}
          />
        )}
      </ScreenWithChrome>
    );
  }

  const journalMetaCard = !isBatchMode ? <JournalMetaCard {...journalMetaProps} /> : null;

  return (
    <Page
      testID="journal-entry-screen"
      onTouchStart={dismissDescriptionOnOutsideTouch}
      keyboardAvoiding
      bodyWidth="form"
      scrollable={!isBatchMode && activeMode !== 'basic'}
      scrollViewProps={
        activeMode !== 'basic'
          ? {
              keyboardShouldPersistTaps: 'handled',
              onScrollBeginDrag: dismissDescriptionOnScroll,
              scrollEventThrottle: 16,
              testID: 'journal-entry-page-scroll-view',
              contentContainerStyle: { paddingBottom: Spacing.xxxxl + Size.xxl },
            }
          : undefined
      }
      header={
        <View style={[styles.headerContainer, { backgroundColor: theme.background }]}>
          {/* Top Bar: Close, title, and mode selector */}
          <View style={styles.topNavRow}>
            <PressScaleTouchable
              onPress={onClose}
              style={styles.headerIconButton}
              accessibilityLabel={AppConfig.strings.common.cancel}
              accessibilityRole="button"
            >
              <AppIcon name={Icon.Close} size={Size.iconMd} color={theme.text} />
            </PressScaleTouchable>

            <View style={styles.titleWrap}>
              <AppText variant="heading" style={styles.headerTitle} numberOfLines={1}>
                {headerTitle}
              </AppText>
            </View>

            <View style={styles.headerActions}>
              <PressScaleTouchable
                onPress={() => setIsModePickerVisible(true)}
                style={[
                  styles.modeBadgePill,
                  {
                    backgroundColor: theme.selected,
                    borderColor: theme.accentMedium,
                  },
                ]}
                accessibilityRole="button"
                accessibilityLabel={`Transaction mode: ${currentModeOption.label}. Tap to change mode.`}
                testID="journal-entry-mode-selector-trigger"
                hitSlop={{
                  top: Spacing.sm,
                  bottom: Spacing.sm,
                  left: Spacing.sm,
                  right: Spacing.sm,
                }}
              >
                <AppText variant="caption" weight="bold" style={{ color: theme.primary }}>
                  {currentModeOption.label}
                </AppText>
                <AppIcon name={Icon.ChevronDown} size={Size.xxs} color={theme.primary} />
              </PressScaleTouchable>
            </View>
          </View>
        </View>
      }
      footer={
        <JournalEntrySubmitBar
          onPress={props.onSubmit}
          disabled={isBatchMode ? batchSubmitDisabled : isSubmitDisabled}
          label={
            isBatchMode
              ? `Post ${props.batchEditor.rows.length} transactions`
              : savesAsPlanned && !isSubmitting
                ? editor.isEdit
                  ? 'Convert to planned'
                  : 'Save as planned'
                : submitLabel
          }
          plannedMode={offersPlanned ? editor.plannedMode : undefined}
          isEdit={editor.isEdit}
          onPlannedModeChange={editor.setPlannedMode}
          loading={isBatchMode ? props.batchEditor.isSubmitting : isSubmitting}
          saveSuccessPulse={saveSuccessPulse}
          missingRequirementHint={missingRequirementHint}
          onDisabledPress={focusMissingField}
        />
      }
    >
      <View style={styles.bodyContent}>
        {activeMode === 'basic' ? (
          <SimpleModePanel
            accounts={accounts}
            editor={editor}
            guidedAutopilot={guidedAutopilot}
            onCreateAccountForTarget={onCreateAccountForTarget}
            onSelectAccountRequest={onSelectAccountRequest}
            workplaceCurrency={valuationCurrency}
            workplaceId={workplaceId}
            peopleGroups={peopleGroups}
            skipLastUsedTransferAccounts={props.isPeopleTransfer}
            initialOpenItemId={initialOpenItemId}
            onCreatePersonRequest={openPersonCreation}
            onTransferOpenItemPlanChange={onTransferOpenItemPlanChange}
            meta={journalMetaProps}
            voiceModalVisible={isVoiceModalVisible}
            onVoiceModalVisibleChange={setIsVoiceModalVisible}
            onScrollBeginDrag={dismissDescriptionOnScroll}
            onCalculatorDone={focusDescription}
            accountFlowRef={accountFlowRef}
          />
        ) : activeMode === 'allocation' ? (
          <>
            {journalMetaCard}
            <SplitModePanel
              accounts={accounts}
              workplaceCurrency={valuationCurrency}
              editor={editor}
              onCreateAccountForTarget={onCreateAccountForTarget}
              people={people}
              peopleGroups={peopleGroups}
              peopleLoading={peopleLoading}
              initialPersonId={initialPersonId}
              workplaceId={workplaceId}
              onQuickAddPerson={onQuickAddPerson}
              onCreatePersonRequest={openPersonCreation}
            />
          </>
        ) : activeMode === 'expert' ? (
          <>
            {journalMetaCard}
            <AdvancedModePanel
              accounts={accounts}
              editor={editor}
              workplaceCurrency={valuationCurrency}
              onCreateAccountForTarget={onCreateAccountForTarget}
              showLineNotes={showEntryNotes}
              peopleGroups={peopleGroups}
              onCreatePersonRequest={openPersonCreation}
            />
          </>
        ) : (
          <BatchModePanel
            editor={props.batchEditor}
            accounts={accounts}
            workplaceCurrency={workplaceCurrency}
            workplaceId={workplaceId}
            summary={props.batchSummary}
            onContinue={props.onContinueBatch}
            onDone={props.onDoneBatch}
            onCreateAccountForTarget={onCreateAccountForTarget}
            peopleGroups={peopleGroups}
            onCreatePersonRequest={openPersonCreation}
          />
        )}
        {activeMode !== 'batch' ? (
          <JournalEntryInboxSource items={props.inboxItems} isEdit={editor.isEdit} />
        ) : null}
      </View>

      {/* Account Picker Modal */}
      <AccountPickerModal
        visible={showAccountPicker}
        title={accountPickerTitle}
        accounts={selectableAccounts}
        peopleGroups={peopleGroups}
        selectedId={selectedAccountId}
        onSelect={onAccountSelected}
        onClose={onCloseAccountPicker}
        onDismiss={onAccountPickerDismiss}
        onCreateRequest={onCreateAccountRequest}
        onCreatePersonRequest={openPersonCreation}
        excludeParentAccounts={true}
      />

      {/* Mode Picker Bottom Sheet */}
      <JournalEntryModePickerModal
        visible={isModePickerVisible}
        activeMode={activeMode}
        isSimpleDisabled={props.isSimpleModeDisabled}
        isSplitDisabled={isSplitModeDisabled}
        onSelectMode={onToggleMode}
        onHelpMode={mode => {
          setIsModePickerVisible(false);
          setHelpMode(mode);
        }}
        onClose={() => setIsModePickerVisible(false)}
      />

      {/* Per-mode Help */}
      {helpMode && (
        <JournalEntryModeInfoModal
          visible
          mode={helpMode}
          isActive={helpMode === activeMode}
          canUseMode={
            helpMode === 'basic'
              ? !props.isSimpleModeDisabled
              : helpMode === 'allocation'
                ? !isSplitModeDisabled
                : true
          }
          onUseMode={onToggleMode}
          onClose={() => setHelpMode(null)}
        />
      )}
    </Page>
  );
}

const styles = StyleSheet.create({
  headerContainer: {
    paddingBottom: Spacing.xs,
  },
  topNavRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.md,
    paddingBottom: Spacing.xs,
  },
  headerIconButton: {
    padding: Spacing.xs,
    minWidth: Size.touchTarget,
    minHeight: Size.touchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleWrap: {
    flex: 1,
    minWidth: 0,
    marginLeft: Spacing.sm,
    justifyContent: 'center',
  },
  headerTitle: {
    textAlign: 'left',
  },
  modeBadgePill: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: Size.touchTarget,
    gap: Spacing.xs,
    paddingHorizontal: Spacing.sm,
    paddingVertical: Spacing.xs,
    borderRadius: Shape.radius.full,
    borderWidth: 1,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
  },
  bodyContent: {
    flex: 1,
    position: 'relative',
    zIndex: 1,
  },
});
