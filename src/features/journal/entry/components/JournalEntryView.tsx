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
import { Opacity, Shape, Size, Spacing } from '@/src/constants/design-tokens';
import { Page } from '@/src/design-system';
import type {
  ComposerDispatch,
  ComposerResult,
  ComposerState,
} from '@/src/features/journal/entry/composerState';
import { JOURNAL_ENTRY_MODE_OPTIONS } from '@/src/features/journal/entry/journalEntryMode';
import type { JournalSuggestion } from '@/src/types/journalSuggestions';
import { AdvancedModePanel } from '@/src/features/journal/entry/modes/advanced/AdvancedModePanel';
import { BatchModePanel } from '@/src/features/journal/entry/modes/batch/BatchModePanel';
import { SimpleModePanel } from '@/src/features/journal/entry/modes/simple/SimpleModePanel';
import { SplitModePanel } from '@/src/features/journal/entry/modes/split/SplitModePanel';
import { useTheme } from '@/src/hooks/use-theme';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { withOpacity } from '@/src/design-system/colorMath';
import { useCallback, useMemo, useRef, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { JournalEntryModeInfoModal } from './JournalEntryModeInfoModal';
import { JournalEntryModePickerModal } from './JournalEntryModePickerModal';
import { JournalEntrySubmitBar } from './JournalEntrySubmitBar';
import { JournalEntryInboxSource } from './JournalEntryInboxSource';
import { JournalMetaCard, type JournalMetaCardProps } from './JournalMetaCard';
import type { AccountFlowHandle, AutopilotAppliedAccount } from './useSimpleFormExpansion';

type EditingState = Extract<ComposerState, { status: 'editing' }>;

/** Renders the composer view model. All mutations go through dispatch. */
export function JournalEntryView({ state, dispatch }: ComposerResult) {
  if (state.status === 'loading' || state.status === 'unavailable') {
    const statusChrome: ScreenNavChrome = {
      kind: 'nav',
      screenTitle: state.chrome.headerTitle,
      onBack: () => dispatch({ type: 'close' }),
    };
    return (
      <ScreenWithChrome chrome={statusChrome}>
        {state.status === 'loading' ? (
          <LoadingView loading />
        ) : (
          <EmptyStateView
            title={
              state.reason === 'not_found' ? 'Transaction not found' : 'Unable to load transaction'
            }
            subtitle="The transaction could not be loaded. Go back and try again."
            icon={Icon.Error}
            primaryActionLabel={AppConfig.strings.common.goBack}
            onPrimaryAction={() => dispatch({ type: 'close' })}
          />
        )}
      </ScreenWithChrome>
    );
  }

  return <JournalEntryEditingView state={state} dispatch={dispatch} />;
}

function JournalEntryEditingView({
  state,
  dispatch,
}: {
  state: EditingState;
  dispatch: ComposerDispatch;
}) {
  const { theme } = useTheme();
  const { chrome, draft, assessment, panels, overlay } = state;
  const { editor, activeMode } = draft;

  const [helpMode, setHelpMode] = useState<EditorMode | null>(null);
  const notesAdded =
    editor.notes.trim() !== '' || editor.lines.some(line => line.notes.trim() !== '');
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
  const [isModePickerVisible, setIsModePickerVisible] = useState(false);
  const descriptionInputRef = useRef<TextInput>(null);
  const isInteractingWithSuggestionsRef = useRef(false);
  const onSuggestionInteractionChange = useCallback((interacting: boolean) => {
    isInteractingWithSuggestionsRef.current = interacting;
  }, []);
  const accountFlowRef = useRef<AccountFlowHandle | null>(null);

  const [hideSuggestions, setHideSuggestions] = useState(false);
  const isBatchMode = activeMode === 'batch';
  const offersPlanned = assessment.submit.offersPlannedChoice;
  const onPresentationScrollBeginDrag = useCallback(() => setHideSuggestions(true), []);
  const onDescriptionFocus = useCallback(() => {
    setHideSuggestions(false);
    dispatch({ type: 'loadSuggestions' });
  }, [dispatch]);
  const setDescription = useCallback(
    (desc: string) => {
      setHideSuggestions(false);
      dispatch({ type: 'loadSuggestions' });
      dispatch({ type: 'setDescription', value: desc });
    },
    [dispatch],
  );
  const onSelectSuggestion = useCallback(
    (suggestion: JournalSuggestion): AutopilotAppliedAccount | undefined => {
      setHideSuggestions(false);
      return dispatch({ type: 'selectSuggestion', suggestion });
    },
    [dispatch],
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
      if (activeMode !== 'basic') return;
      accountFlowRef.current?.start(applied);
    },
    [activeMode],
  );
  const handleSelectSuggestion = useCallback(
    (suggestion: JournalSuggestion) => {
      const applied = onSelectSuggestion(suggestion);
      if (
        activeMode === 'basic' &&
        suggestion.route.sources.length === 1 &&
        suggestion.route.destinations.length === 1
      ) {
        return;
      }
      startGuidedAccountFlow(applied);
    },
    [onSelectSuggestion, activeMode, startGuidedAccountFlow],
  );
  const focusMissingField = useCallback(() => {
    const target = assessment.submit.focusTarget;
    if (target === 'amount') accountFlowRef.current?.focusAmount?.();
    else accountFlowRef.current?.start(undefined, target);
  }, [assessment.submit.focusTarget]);
  const openPersonCreation = useCallback(() => {
    if (overlay.accountPicker.visible) dispatch({ type: 'closeAccountPicker' });
    AppNavigation.toPersonCreation(draft.workplaceId);
  }, [dispatch, draft.workplaceId, overlay.accountPicker.visible]);

  const journalMetaProps = useMemo<JournalMetaCardProps>(
    () => ({
      description: editor.description,
      setDescription,
      date: editor.journalDate,
      setDate: value => dispatch({ type: 'setDate', value }),
      time: editor.journalTime,
      setTime: value => dispatch({ type: 'setTime', value }),
      notes: editor.notes,
      setNotes: value => dispatch({ type: 'setNotes', value }),
      notesAdded,
      showNotes: showEntryNotes,
      onNotesVisibilityChange: setShowEntryNotes,
      suggestions: draft.suggestions,
      suggestionState: draft.suggestionState,
      onSelectSuggestion: handleSelectSuggestion,
      activeTabType: activeMode === 'basic' ? editor.transactionType : undefined,
      accounts: draft.accounts,
      onDescriptionFocus,
      hideSuggestions,
      onSuggestionInteractionChange,
      onVoiceInputPress: activeMode === 'basic' ? () => setIsVoiceModalVisible(true) : undefined,
      showBanner: draft.showEditBanner,
      bannerText: draft.editBannerText,
      onDescriptionSubmitEditing: activeMode === 'basic' ? startGuidedAccountFlow : undefined,
      descriptionInputRef,
    }),
    [
      activeMode,
      descriptionInputRef,
      dispatch,
      draft.accounts,
      draft.editBannerText,
      draft.showEditBanner,
      draft.suggestionState,
      draft.suggestions,
      editor.description,
      editor.journalDate,
      editor.journalTime,
      editor.notes,
      editor.transactionType,
      handleSelectSuggestion,
      hideSuggestions,
      notesAdded,
      onDescriptionFocus,
      onSuggestionInteractionChange,
      setDescription,
      setShowEntryNotes,
      showEntryNotes,
      startGuidedAccountFlow,
    ],
  );

  const currentModeOption =
    JOURNAL_ENTRY_MODE_OPTIONS.find(opt => opt.id === activeMode) || JOURNAL_ENTRY_MODE_OPTIONS[0];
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
          <View style={styles.topNavRow}>
            <PressScaleTouchable
              onPress={() => dispatch({ type: 'close' })}
              style={styles.headerIconButton}
              accessibilityLabel={AppConfig.strings.common.cancel}
              accessibilityRole="button"
            >
              <AppIcon name={Icon.Close} size={Size.iconMd} color={theme.text} />
            </PressScaleTouchable>

            <View style={styles.titleWrap}>
              <AppText variant="heading" style={styles.headerTitle} numberOfLines={1}>
                {chrome.headerTitle}
              </AppText>
            </View>

            <View style={styles.headerActions}>
              <PressScaleTouchable
                onPress={() => setIsModePickerVisible(true)}
                style={[
                  styles.modeBadgePill,
                  {
                    backgroundColor: withOpacity(theme.primary, Opacity.soft),
                    borderColor: withOpacity(theme.primary, Opacity.medium),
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
          onPress={() => dispatch({ type: 'submit' })}
          disabled={isBatchMode ? assessment.batch.disabled : assessment.submit.disabled}
          label={assessment.submit.effectiveLabel}
          plannedMode={offersPlanned ? editor.plannedMode : undefined}
          isEdit={editor.isEdit}
          onPlannedModeChange={mode => dispatch({ type: 'setPlannedMode', mode })}
          loading={isBatchMode ? assessment.batch.isSubmitting : assessment.submit.isSubmitting}
          saveSuccessPulse={draft.saveSuccessPulse}
          missingRequirementHint={isBatchMode ? null : assessment.submit.hint}
          onDisabledPress={focusMissingField}
        />
      }
    >
      <View style={styles.bodyContent}>
        {activeMode === 'basic' ? (
          <SimpleModePanel
            {...panels.simple}
            dispatch={dispatch}
            meta={journalMetaProps}
            voiceModalVisible={isVoiceModalVisible}
            onVoiceModalVisibleChange={setIsVoiceModalVisible}
            onScrollBeginDrag={dismissDescriptionOnScroll}
            onCalculatorDone={focusDescription}
            accountFlowRef={accountFlowRef}
            onCreatePersonRequest={openPersonCreation}
          />
        ) : activeMode === 'allocation' ? (
          <>
            {journalMetaCard}
            <SplitModePanel
              {...panels.split}
              dispatch={dispatch}
              onCreatePersonRequest={openPersonCreation}
            />
          </>
        ) : activeMode === 'expert' ? (
          <>
            {journalMetaCard}
            <AdvancedModePanel
              {...panels.advanced}
              dispatch={dispatch}
              showLineNotes={showEntryNotes}
              onCreatePersonRequest={openPersonCreation}
            />
          </>
        ) : (
          <BatchModePanel {...panels.batch} dispatch={dispatch} summary={overlay.batchSummary} />
        )}
        {!isBatchMode ? (
          <JournalEntryInboxSource items={draft.inboxItems} isEdit={editor.isEdit} />
        ) : null}
      </View>

      <AccountPickerModal
        visible={overlay.accountPicker.visible}
        title={overlay.accountPicker.title}
        accounts={overlay.accountPicker.accounts}
        peopleGroups={overlay.accountPicker.peopleGroups}
        selectedId={overlay.accountPicker.selectedId}
        onSelect={accountId => dispatch({ type: 'selectAccount', accountId })}
        onClose={() => dispatch({ type: 'closeAccountPicker' })}
        onDismiss={() => dispatch({ type: 'dismissAccountPicker' })}
        onCreateRequest={intent => dispatch({ type: 'createAccountRequest', intent })}
        onCreatePersonRequest={openPersonCreation}
        excludeParentAccounts={true}
      />

      <JournalEntryModePickerModal
        visible={isModePickerVisible}
        activeMode={activeMode}
        isSimpleDisabled={draft.isSimpleModeDisabled}
        isSplitDisabled={draft.isSplitModeDisabled}
        onSelectMode={mode => dispatch({ type: 'toggleMode', mode })}
        onHelpMode={mode => {
          setIsModePickerVisible(false);
          setHelpMode(mode);
        }}
        onClose={() => setIsModePickerVisible(false)}
      />

      {helpMode && (
        <JournalEntryModeInfoModal
          visible
          mode={helpMode}
          isActive={helpMode === activeMode}
          canUseMode={
            helpMode === 'basic'
              ? !draft.isSimpleModeDisabled
              : helpMode === 'allocation'
                ? !draft.isSplitModeDisabled
                : true
          }
          onUseMode={mode => dispatch({ type: 'toggleMode', mode })}
          onClose={() => setHelpMode(null)}
        />
      )}
    </Page>
  );
}

type EditorMode = 'basic' | 'allocation' | 'expert' | 'batch';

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
