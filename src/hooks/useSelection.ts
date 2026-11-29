import { useCallback, useEffect, useState } from 'react';
import { BackHandler } from 'react-native';
import { useNavigation } from 'expo-router';
import { triggerPressHaptic } from '@/src/design-system/haptics';

export interface UseSelectionResult<T> {
  selectedIds: Set<T>;
  isSelectionModeActive: boolean;
  toggleSelection: (id: T) => void;
  toggleMultiple: (ids: T[]) => void;
  onLongPressItem: (id: T) => void;
  selectAll: (allIds: T[]) => void;
  clearItems: () => void;
  exitSelectionMode: () => void;
  setSelectedIds: React.Dispatch<React.SetStateAction<Set<T>>>;
}

/**
 * useSelection - Standardized multi-selection hook with explicit mode and haptics
 */
export function useSelection<T>(scopeKey?: string): UseSelectionResult<T> {
  const [storedSelection, setSelection] = useState(() => ({
    scope: { key: scopeKey },
    selectedIds: new Set<T>(),
    isSelectionModeActive: false,
  }));
  let selection = storedSelection;
  if (selection.scope.key !== scopeKey) {
    selection = { scope: { key: scopeKey }, selectedIds: new Set(), isSelectionModeActive: false };
    setSelection(selection);
  }
  const { scope, selectedIds, isSelectionModeActive } = selection;

  const setSelectedIds = useCallback<UseSelectionResult<T>['setSelectedIds']>(
    update => {
      setSelection(current =>
        current.scope === scope
          ? {
              ...current,
              selectedIds: typeof update === 'function' ? update(current.selectedIds) : update,
            }
          : current,
      );
    },
    [scope],
  );
  const setSelectionModeActive = useCallback(
    (active: boolean) => {
      setSelection(current =>
        current.scope === scope ? { ...current, isSelectionModeActive: active } : current,
      );
    },
    [scope],
  );

  const toggleSelection = useCallback(
    (id: T) => {
      setSelectedIds(prev => {
        const next = new Set(prev);
        if (next.has(id)) {
          next.delete(id);
        } else {
          next.add(id);
        }

        return next;
      });
    },
    [setSelectedIds],
  );

  const toggleMultiple = useCallback(
    (ids: T[]) => {
      if (ids.length === 0) return;
      triggerPressHaptic('selection');

      setSelectedIds(prev => {
        const next = new Set(prev);
        const allSelected = ids.every(id => prev.has(id));

        if (allSelected) {
          for (const id of ids) {
            next.delete(id);
          }
        } else {
          for (const id of ids) {
            next.add(id);
          }
        }

        return next;
      });

      setSelectionModeActive(true);
    },
    [setSelectedIds, setSelectionModeActive],
  );

  const onLongPressItem = useCallback(
    (id: T) => {
      toggleSelection(id);
      triggerPressHaptic('selection');

      setSelectionModeActive(true);
    },
    [setSelectionModeActive, toggleSelection],
  );

  const selectAll = useCallback(
    (allIds: T[]) => {
      const next = new Set(allIds);
      setSelectedIds(next);
      setSelectionModeActive(true);
    },
    [setSelectedIds, setSelectionModeActive],
  );

  const clearItems = useCallback(() => {
    const next = new Set<T>();
    setSelectedIds(next);
  }, [setSelectedIds]);

  const exitSelectionMode = useCallback(() => {
    setSelectedIds(new Set());
    setSelectionModeActive(false);
  }, [setSelectedIds, setSelectionModeActive]);

  const navigation = useNavigation();

  useEffect(() => {
    if (!isSelectionModeActive) return;

    const backAction = () => {
      const isFocused = navigation ? navigation.isFocused() : true;
      if (isFocused) {
        exitSelectionMode();
        return true;
      }
      return false;
    };

    const backHandler = BackHandler.addEventListener('hardwareBackPress', backAction);
    return () => backHandler.remove();
  }, [isSelectionModeActive, exitSelectionMode, navigation]);

  return {
    selectedIds,
    isSelectionModeActive,
    toggleSelection,
    toggleMultiple,
    onLongPressItem,
    selectAll,
    clearItems,
    exitSelectionMode,
    setSelectedIds,
  };
}
