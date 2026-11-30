import { preferences } from '@/src/services/preferences';
import type { UIPreferences } from '@/src/services/preferences';
import { useCallback, useSyncExternalStore } from 'react';

export function usePreference<K extends keyof UIPreferences>(key: K) {
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      const subscription = preferences.observe(key).subscribe(() => onStoreChange());
      return () => subscription.unsubscribe();
    },
    [key],
  );

  const getSnapshot = useCallback(() => preferences.getSnapshot()[key], [key]);

  const value = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  const setValue = useCallback(
    (nextValue: UIPreferences[K]) => {
      preferences.update({ [key]: nextValue } as Partial<UIPreferences>);
    },
    [key],
  );

  return { value, setValue };
}
