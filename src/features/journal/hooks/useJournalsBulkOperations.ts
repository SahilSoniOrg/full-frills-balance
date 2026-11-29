import type { SelectionAction } from '@/src/components/shared/SelectionActionBar';
import { AppConfig } from '@/src/constants';
import type {
  JournalActiveModal,
  JournalListModalsProps,
} from '@/src/features/journal/types/modals';
import { useListSelection } from '@/src/hooks/useListSelection';
import type { UseSelectionResult } from '@/src/hooks/useSelection';
import {
  bulkChangeJournalAccount as bulkChangeJournalAccountCommand,
  bulkDeleteJournals as bulkDeleteJournalsCommand,
  bulkDuplicateJournals as bulkDuplicateJournalsCommand,
  bulkRestoreJournals as bulkRestoreJournalsCommand,
  bulkRenameJournals as bulkRenameJournalsCommand,
  mergeJournals as mergeJournalsCommand,
  undoBulkChangeJournalAccount as undoBulkChangeJournalAccountCommand,
} from '@/src/services/journal/bulk';
import { AccountId, JournalId, WorkplaceId } from '@/src/types/ids';
import { EnrichedJournal } from '@/src/types/domainReadModels';
import { confirm, showErrorAlert, toast } from '@/src/services/feedback/alerts';
import { useCallback, useMemo, useRef, useState } from 'react';
import { Icon } from '@/src/types/domainIcons';

function useSingleFlightCallback(fn: () => Promise<void>): () => Promise<void> {
  const inFlightRef = useRef(false);
  return useCallback(async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    try {
      await fn();
    } finally {
      inFlightRef.current = false;
    }
  }, [fn]);
}

interface UseJournalsBulkOperationsInput {
  workplaceId?: WorkplaceId;
  journals: EnrichedJournal[];
  selection: Pick<UseSelectionResult<JournalId>, 'selectedIds' | 'exitSelectionMode'>;
  onShareSelected: () => void;
}

export function useJournalsBulkOperations({
  workplaceId,
  journals,
  selection,
  onShareSelected,
}: UseJournalsBulkOperationsInput) {
  const {
    activeModal,
    openModal,
    closeModal,
    selectedItems: selectedJournals,
    runUndoableAction,
    buildActions,
  } = useListSelection<EnrichedJournal, JournalId, JournalActiveModal>({
    items: journals,
    selection,
    scope: workplaceId,
  });

  // 1. Bulk Rename
  const handleOpenBulkRename = useCallback(() => {
    if (selectedJournals.length === 0) return;
    openModal({ type: 'bulkRename', journals: selectedJournals });
  }, [selectedJournals, openModal]);

  const handleBulkRenameSave = useCallback(
    async (namesByJournalId: Record<JournalId, string>) => {
      if (!workplaceId) return;

      const trimmedEntries = Object.entries(namesByJournalId).map(
        ([id, name]) => [id as JournalId, name.trim()] as const,
      );
      const renames: Record<JournalId, string> = {};
      for (const [id, name] of trimmedEntries) {
        renames[id] = name;
      }

      await runUndoableAction(
        () => bulkRenameJournalsCommand(workplaceId, renames),
        res => bulkRenameJournalsCommand(workplaceId, res.inverseRenames),
        res =>
          res.renamedCount > 0
            ? `Updated names for ${res.renamedCount} journal entr${res.renamedCount === 1 ? 'y' : 'ies'}`
            : '',
        {
          errorMessage: 'Failed to update journal entry names',
          undoSuccessMessage: 'Rename undone',
          onUndoError: error => showErrorAlert(error, 'Failed to undo rename'),
        },
      );
    },
    [workplaceId, runUndoableAction],
  );

  const [isDuplicating, setIsDuplicating] = useState(false);

  // 2. Bulk Duplicate
  const runBulkDuplicate = useCallback(async () => {
    if (!workplaceId || selection.selectedIds.size === 0) return;
    const ids = Array.from(selection.selectedIds);
    setIsDuplicating(true);

    try {
      await runUndoableAction(
        () => bulkDuplicateJournalsCommand(workplaceId, ids),
        duplicated =>
          bulkDeleteJournalsCommand(
            workplaceId,
            duplicated.map(journal => journal.id),
          ),
        duplicated =>
          `Duplicated ${duplicated.length} entr${duplicated.length === 1 ? 'y' : 'ies'}`,
        {
          errorMessage: 'Failed to duplicate entries',
          undoSuccessMessage: 'Duplicated entries removed',
          onUndoError: error => showErrorAlert(error, 'Failed to undo duplication'),
        },
      );
    } finally {
      setIsDuplicating(false);
    }
  }, [workplaceId, selection.selectedIds, runUndoableAction]);
  const handleBulkDuplicate = useSingleFlightCallback(runBulkDuplicate);

  // 3. Merge
  const handleOpenMerge = useCallback(() => {
    if (selection.selectedIds.size < 2) {
      toast.info('Select at least 2 entries to merge.');
      return;
    }
    openModal({ type: 'merge', journalIds: Array.from(selection.selectedIds) });
  }, [selection.selectedIds, openModal]);

  const handleMergeConfirm = useCallback(
    async (params: { description: string; journalDate: number }) => {
      const ids =
        activeModal?.type === 'merge' ? activeModal.journalIds : Array.from(selection.selectedIds);
      if (!workplaceId || ids.length < 2) return;
      try {
        await mergeJournalsCommand(workplaceId, ids, params);
        selection.exitSelectionMode();
        closeModal();
        toast.success(`Successfully merged ${ids.length} entries into 1`);
      } catch (error) {
        showErrorAlert(error, 'Failed to merge entries');
      }
    },
    [workplaceId, activeModal, selection, closeModal],
  );

  // 4. Change Account (Destination / Source)
  const handleOpenChangeAccount = useCallback(() => {
    if (selection.selectedIds.size === 0) return;
    openModal({ type: 'bulkChangeAccount', journalIds: Array.from(selection.selectedIds) });
  }, [selection.selectedIds, openModal]);

  const handleBulkChangeAccountSelect = useCallback(
    async (targetLeg: 'debit' | 'credit', newAccountId: AccountId) => {
      const ids =
        activeModal?.type === 'bulkChangeAccount'
          ? activeModal.journalIds
          : Array.from(selection.selectedIds);
      if (!workplaceId || ids.length === 0) return;
      const legName = targetLeg === 'debit' ? 'Destination' : 'Source';

      await runUndoableAction(
        () => bulkChangeJournalAccountCommand(workplaceId, ids, targetLeg, newAccountId),
        res =>
          undoBulkChangeJournalAccountCommand(workplaceId, res.originalAccountIdByTransactionId),
        res =>
          `Updated ${legName} account for ${res.updatedCount} entr${res.updatedCount === 1 ? 'y' : 'ies'}`,
        {
          errorMessage: 'Failed to update entry account',
          undoSuccessMessage: 'Account change undone',
          onUndoError: error => showErrorAlert(error, 'Failed to undo account change'),
        },
      );
    },
    [workplaceId, activeModal, selection.selectedIds, runUndoableAction],
  );

  // 5. Bulk Delete
  const handleBulkDelete = useCallback(() => {
    if (!workplaceId || selection.selectedIds.size === 0) return;
    const ids = Array.from(selection.selectedIds);

    confirm.show({
      title: 'Delete Entries',
      message: `Are you sure you want to delete ${ids.length} selected entr${ids.length === 1 ? 'y' : 'ies'}?`,
      confirmText: 'Delete',
      cancelText: 'Cancel',
      destructive: true,
      onConfirm: async () => {
        await runUndoableAction(
          () => bulkDeleteJournalsCommand(workplaceId, ids),
          token => bulkRestoreJournalsCommand(workplaceId, token),
          `Deleted ${ids.length} entr${ids.length === 1 ? 'y' : 'ies'}`,
          {
            errorMessage: 'Failed to delete entries',
            undoSuccessMessage: 'Deleted entries restored',
            onUndoError: error => showErrorAlert(error, 'Failed to undo deletion'),
          },
        );
      },
      onCancel: () => {},
      onClose: () => {},
    });
  }, [workplaceId, selection, runUndoableAction]);

  // Bulk Selection Actions for SelectionActionBar
  const actions: SelectionAction[] = useMemo(
    () =>
      buildActions([
        {
          action: {
            name: Icon.Edit,
            label: 'Rename',
            onPress: handleOpenBulkRename,
            variant: 'surface',
            isPrimary: true,
            accessibilityLabel: 'Edit names of selected transactions',
          },
          isEnabled: count => count > 0,
        },
        {
          action: {
            name: Icon.Copy,
            label: 'Duplicate',
            onPress: handleBulkDuplicate,
            variant: 'surface',
            accessibilityLabel: 'Duplicate selected transactions',
          },
          isEnabled: count => count > 0 && !isDuplicating,
        },
        {
          action: {
            name: Icon.Merge,
            label: 'Merge',
            disabledHint: AppConfig.strings.selection.hints.mergeRequiresTwo,
            onPress: handleOpenMerge,
            variant: 'surface',
            accessibilityLabel: 'Merge selected transactions',
          },
          isEnabled: count => count >= 2,
        },
        {
          action: {
            name: Icon.SwapHorizontal,
            label: 'Change Account',
            onPress: handleOpenChangeAccount,
            variant: 'surface',
            accessibilityLabel: 'Change accounts for selected transactions',
          },
          isEnabled: count => count > 0,
        },
        {
          action: {
            name: Icon.Share,
            label: 'Share',
            onPress: onShareSelected,
            variant: 'primary',
            isPrimary: true,
            accessibilityLabel: 'Share selected transactions',
          },
          isEnabled: count => count > 0,
        },
        {
          action: {
            name: Icon.Delete,
            label: 'Delete',
            onPress: handleBulkDelete,
            variant: 'error',
            isPrimary: true,
            accessibilityLabel: 'Delete selected transactions',
          },
          isEnabled: count => count > 0,
        },
      ]),
    [
      buildActions,
      handleOpenBulkRename,
      handleBulkDuplicate,
      isDuplicating,
      handleOpenMerge,
      handleOpenChangeAccount,
      onShareSelected,
      handleBulkDelete,
    ],
  );

  const modals = useMemo(
    (): JournalListModalsProps => ({
      activeModal,
      workplaceId,
      onCloseModal: closeModal,
      onBulkRenameSave: handleBulkRenameSave,
      onMergeConfirm: handleMergeConfirm,
      onBulkChangeAccountSelect: handleBulkChangeAccountSelect,
    }),
    [
      activeModal,
      workplaceId,
      closeModal,
      handleBulkRenameSave,
      handleMergeConfirm,
      handleBulkChangeAccountSelect,
    ],
  );

  return {
    activeModal,
    selectedJournals,
    closeModal,
    handleOpenBulkRename,
    handleBulkRenameSave,
    handleBulkDuplicate,
    handleOpenMerge,
    handleMergeConfirm,
    handleOpenChangeAccount,
    handleBulkChangeAccountSelect,
    handleBulkDelete,
    actions,
    modals,
  };
}
