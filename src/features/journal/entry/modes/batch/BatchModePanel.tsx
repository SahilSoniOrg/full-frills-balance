import { BulkEntryGrid } from '@/src/features/journal/entry/components/BulkEntryGrid';
import { BulkSaveSummaryModal } from '@/src/features/journal/entry/components/BulkSaveSummaryModal';
import type { SavedJournalSummary } from '@/src/features/journal/entry/types/bulkJournal';
import { bindRowAccountCreate } from '@/src/features/journal/entry/hooks/useJournalEntryAccountPicker';
import type { JournalAccountCreateTarget } from '@/src/features/journal/entry/hooks/useJournalEntryAccountPicker';
import type { CreateAccountIntent } from '@/src/components/account-selection';
import type { ComposerDispatch, ComposerPanels } from '@/src/features/journal/entry/composerState';
import { useCallback } from 'react';

export type BatchModePanelProps = ComposerPanels['batch'] & {
  dispatch: ComposerDispatch;
  summary: { count: number; items: SavedJournalSummary[] } | null;
};

export function BatchModePanel({
  editor,
  accounts,
  workplaceCurrency,
  workplaceId,
  summary,
  dispatch,
}: BatchModePanelProps) {
  const onCreateAccountForTarget = useCallback(
    (target: JournalAccountCreateTarget, intent: CreateAccountIntent) =>
      dispatch({ type: 'createAccountForTarget', target, intent }),
    [dispatch],
  );
  return (
    <>
      <BulkEntryGrid
        rows={editor.rows}
        submitError={editor.submitError}
        accounts={accounts}
        workplaceCurrency={workplaceCurrency}
        workplaceId={workplaceId}
        addRow={editor.addRow}
        removeRow={editor.removeRow}
        clearRows={editor.clearRows}
        rowActions={editor.rowActions}
        swapRowAccounts={editor.swapRowAccounts}
        refreshRowRate={editor.refreshRowRate}
        onCreateAccountRequest={bindRowAccountCreate('batchRow', onCreateAccountForTarget)}
        isAtMaxRows={editor.isAtMaxRows}
      />
      <BulkSaveSummaryModal
        summary={summary}
        onClose={() => dispatch({ type: 'continueBatch' })}
        onContinueBulk={() => dispatch({ type: 'continueBatch' })}
        onDone={() => dispatch({ type: 'doneBatch' })}
      />
    </>
  );
}
