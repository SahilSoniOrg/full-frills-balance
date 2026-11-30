import type { CreateAccountIntent } from '@/src/components/account-selection';
import { Spacing } from '@/src/constants/design-tokens';
import { VoiceInputModal } from '@/src/features/journal/entry/components/VoiceInputModal';
import { SimpleForm } from '@/src/features/journal/entry/components/SimpleForm';
import type { JournalMetaCardProps } from '@/src/features/journal/entry/components/JournalMetaCard';
import type { AccountFlowHandle } from '@/src/features/journal/entry/components/useSimpleFormExpansion';
import { useGuidedModeController } from '@/src/features/journal/entry/hooks/useGuidedModeController';
import type {
  ComposerDispatch,
  ComposerPanels,
  TransferOpenItemPlan,
} from '@/src/features/journal/entry/composerState';
import type {
  JournalAccountCreateTarget,
  JournalEntryAccountPickerRequestOptions,
} from '@/src/features/journal/entry/hooks/useJournalEntryAccountPicker';
import { resolveSimpleTypeAccentColor } from '@/src/features/journal/entry/journalEntryPresentation';
import { useTheme } from '@/src/hooks/use-theme';
import { useCallback, type RefObject } from 'react';
import { StyleSheet, View } from 'react-native';

export type SimpleModePanelProps = ComposerPanels['simple'] & {
  dispatch: ComposerDispatch;
  meta: JournalMetaCardProps;
  /** Local screen UI: the voice trigger lives in JournalMetaCard. */
  voiceModalVisible: boolean;
  onVoiceModalVisibleChange: (visible: boolean) => void;
  onScrollBeginDrag?: () => void;
  onCalculatorDone?: () => void;
  accountFlowRef?: RefObject<AccountFlowHandle | null>;
  onCreatePersonRequest?: () => void;
};

export function SimpleModePanel({
  accounts,
  editor,
  guidedAutopilot,
  workplaceId,
  workplaceCurrency,
  peopleGroups,
  skipLastUsedTransferAccounts,
  initialOpenItemId,
  dispatch,
  meta,
  voiceModalVisible,
  onVoiceModalVisibleChange,
  onScrollBeginDrag,
  onCalculatorDone,
  accountFlowRef,
  onCreatePersonRequest,
}: SimpleModePanelProps) {
  const { theme } = useTheme();
  const onSelectAccountRequest = useCallback(
    (lineId: string, options?: JournalEntryAccountPickerRequestOptions) =>
      dispatch({ type: 'selectAccountRequest', lineId, options }),
    [dispatch],
  );
  const onCreateAccountForTarget = useCallback(
    (target: JournalAccountCreateTarget, intent: CreateAccountIntent) =>
      dispatch({ type: 'createAccountForTarget', target, intent }),
    [dispatch],
  );
  const onTransferOpenItemPlanChange = useCallback(
    (plan: TransferOpenItemPlan | null) => dispatch({ type: 'transferOpenItemPlanChange', plan }),
    [dispatch],
  );
  const { simpleEditor, precision, handleApplyVoiceInput, autopilotActive, firstAutopilotRole } =
    useGuidedModeController({
      accounts,
      editor,
      guidedAutopilot,
      skipLastUsedTransferAccounts,
      onSelectAccountRequest,
    });
  const activeColor = resolveSimpleTypeAccentColor(simpleEditor.type, theme);

  return (
    <>
      <View style={styles.container}>
        <SimpleForm
          editor={simpleEditor}
          meta={meta}
          peopleGroups={peopleGroups}
          onScrollBeginDrag={onScrollBeginDrag}
          accentColor={activeColor}
          precision={precision}
          onCreateAccountRequest={(role, intent) =>
            onCreateAccountForTarget({ kind: 'role', role }, intent)
          }
          autoFocusAmount={autopilotActive}
          autopilotFirstRole={firstAutopilotRole}
          onCalculatorDone={onCalculatorDone}
          accountFlowRef={accountFlowRef}
          workplaceId={workplaceId}
          workplaceCurrency={workplaceCurrency}
          initialOpenItemId={initialOpenItemId}
          onCreatePersonRequest={onCreatePersonRequest}
          onTransferOpenItemPlanChange={onTransferOpenItemPlanChange}
        />
      </View>

      <VoiceInputModal
        visible={voiceModalVisible}
        onClose={() => onVoiceModalVisibleChange(false)}
        onApply={handleApplyVoiceInput}
        workplaceId={workplaceId}
      />
    </>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    gap: Spacing.xs,
  },
});
