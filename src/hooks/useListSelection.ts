import type { SelectionAction } from '@/src/components/shared/SelectionActionBar';
import { useUndoableAction } from '@/src/hooks/useUndoableAction';
import { useCallback, useMemo, useState } from 'react';
import type { UseSelectionResult } from '@/src/hooks/useSelection';

export interface SelectionActionDefinition<TCount extends number = number> {
  action: SelectionAction;
  isVisible?: (selectedCount: TCount) => boolean;
  isEnabled?: (selectedCount: TCount) => boolean;
}

export interface UseListSelectionInput<TItem extends { id: TId }, TId extends string | number> {
  items: TItem[];
  selection: Pick<UseSelectionResult<TId>, 'selectedIds' | 'exitSelectionMode'>;
  scope?: string;
  onCloseModal?: () => void;
}

/**
 * Pure selection-derived data: an id→item index plus the currently-selected
 * subset, all derived from `items` and a `useSelection` result.
 *
 * `TItem` must expose a stable `id` of type `TId` — this is why the hook takes
 * no `getId` accessor. Deriving the key from `item.id` directly (rather than a
 * caller-supplied function) is what keeps `itemsById` referentially stable: a
 * per-render `getId` arrow would otherwise defeat the memo.
 */
export function useSelectedItemMap<TItem extends { id: TId }, TId extends string | number>(
  items: TItem[],
  selection: Pick<UseSelectionResult<TId>, 'selectedIds'>,
) {
  const itemsById = useMemo(
    () => new Map(items.map(item => [item.id, item] as [TId, TItem])),
    [items],
  );

  const selectedItems = useMemo(
    () =>
      Array.from(selection.selectedIds)
        .map(id => itemsById.get(id))
        .filter((item): item is TItem => item !== undefined),
    [selection.selectedIds, itemsById],
  );

  return { itemsById, selectedItems };
}

export function buildListSelectionActions(
  definitions: SelectionActionDefinition<number>[],
  selectedCount: number,
): SelectionAction[] {
  return definitions
    .filter(({ isVisible }) => isVisible?.(selectedCount) ?? true)
    .map(({ action, isEnabled }) => ({
      ...action,
      disabled: action.disabled ?? !(isEnabled?.(selectedCount) ?? true),
    }));
}

export interface UseListSelectionResult<TItem, TId extends string | number, TModal> {
  itemsById: Map<TId, TItem>;
  selectedItems: TItem[];
  activeModal: TModal;
  openModal: (modal: Exclude<TModal, null>) => void;
  closeModal: () => void;
  runUndoableAction: ReturnType<typeof useUndoableAction>;
  buildActions: (definitions: SelectionActionDefinition<number>[]) => SelectionAction[];
}

export function useListSelection<
  TItem extends { id: TId },
  TId extends string | number,
  TModal = string | null,
>({
  items,
  selection,
  scope: scopeKey,
  onCloseModal,
}: UseListSelectionInput<TItem, TId>): UseListSelectionResult<TItem, TId, TModal> {
  const [storedModal, setModal] = useState(() => ({
    scope: { key: scopeKey },
    value: null as TModal,
  }));
  let modal = storedModal;
  if (modal.scope.key !== scopeKey) {
    modal = { scope: { key: scopeKey }, value: null as TModal };
    setModal(modal);
  }
  const { scope, value: activeModal } = modal;
  const { itemsById, selectedItems } = useSelectedItemMap(items, selection);
  const closeModal = useCallback(() => {
    setModal(current => (current.scope === scope ? { scope, value: null as TModal } : current));
    onCloseModal?.();
  }, [onCloseModal, scope]);
  const openModal = useCallback(
    (modal: Exclude<TModal, null>) =>
      setModal(current => (current.scope === scope ? { scope, value: modal } : current)),
    [scope],
  );
  const runUndoableAction = useUndoableAction(selection.exitSelectionMode, closeModal);
  const buildActions = useCallback(
    (definitions: SelectionActionDefinition<number>[]) =>
      buildListSelectionActions(definitions, selection.selectedIds.size),
    [selection.selectedIds.size],
  );

  return {
    itemsById,
    selectedItems,
    activeModal,
    openModal,
    closeModal,
    runUndoableAction,
    buildActions,
  };
}
