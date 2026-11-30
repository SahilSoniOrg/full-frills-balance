import { SplitForm } from '@/src/features/journal/entry/components/SplitForm';
import { useSplitJournalEditor } from '@/src/features/journal/entry/hooks/useSplitJournalEditor';
import { bindRowAccountCreate } from '@/src/features/journal/entry/hooks/useJournalEntryAccountPicker';
import type { CreateAccountIntent } from '@/src/components/account-selection';
import type { ComposerDispatch, ComposerPanels } from '@/src/features/journal/entry/composerState';
import type { JournalAccountCreateTarget } from '@/src/features/journal/entry/hooks/useJournalEntryAccountPicker';
import { useCallback } from 'react';

export type SplitModePanelProps = ComposerPanels['split'] & {
  dispatch: ComposerDispatch;
  onCreatePersonRequest?: () => void;
};

export function SplitModePanel({
  accounts,
  workplaceCurrency,
  editor,
  people,
  peopleGroups,
  initialPersonId,
  onQuickAddPerson,
  workplaceId,
  dispatch,
  onCreatePersonRequest,
}: SplitModePanelProps) {
  const onCreateAccountForTarget = useCallback(
    (target: JournalAccountCreateTarget, intent: CreateAccountIntent) =>
      dispatch({ type: 'createAccountForTarget', target, intent }),
    [dispatch],
  );
  const splitEditor = useSplitJournalEditor({
    accounts,
    workplaceCurrency,
    editor,
  });
  return (
    <SplitForm
      {...splitEditor}
      people={people}
      peopleGroups={peopleGroups}
      initialPersonId={initialPersonId}
      onQuickAddPerson={onQuickAddPerson}
      workplaceId={workplaceId}
      onCreatePersonRequest={onCreatePersonRequest}
      onCreateAccountRequestForRow={bindRowAccountCreate('splitRow', onCreateAccountForTarget)}
    />
  );
}
