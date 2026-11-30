import type { CreateAccountIntent } from '@/src/components/account-selection';
import { AdvancedForm } from '@/src/features/journal/entry/components/AdvancedForm';
import { useAdvancedJournalForm } from '@/src/features/journal/entry/hooks/useAdvancedJournalForm';
import { bindRowAccountCreate } from '@/src/features/journal/entry/hooks/useJournalEntryAccountPicker';
import type { JournalAccountCreateTarget } from '@/src/features/journal/entry/hooks/useJournalEntryAccountPicker';
import type { ComposerDispatch, ComposerPanels } from '@/src/features/journal/entry/composerState';
import { useCallback } from 'react';

export type AdvancedModePanelProps = ComposerPanels['advanced'] & {
  dispatch: ComposerDispatch;
  /** Local screen state: JournalEntryView owns notes visibility. */
  showLineNotes?: boolean;
  onCreatePersonRequest?: () => void;
};

export function AdvancedModePanel({
  accounts,
  editor,
  workplaceCurrency,
  peopleGroups,
  showLineNotes,
  dispatch,
  onCreatePersonRequest,
}: AdvancedModePanelProps) {
  const onCreateAccountForTarget = useCallback(
    (target: JournalAccountCreateTarget, intent: CreateAccountIntent) =>
      dispatch({ type: 'createAccountForTarget', target, intent }),
    [dispatch],
  );
  const form = useAdvancedJournalForm({
    editor,
    accounts,
    workplaceCurrency,
  });

  return (
    <AdvancedForm
      {...form}
      showLineNotes={showLineNotes}
      peopleGroups={peopleGroups}
      transactionType={editor.transactionType}
      onCreatePersonRequest={onCreatePersonRequest}
      onCreateAccountRequestForRow={bindRowAccountCreate('advancedRow', onCreateAccountForTarget)}
    />
  );
}
