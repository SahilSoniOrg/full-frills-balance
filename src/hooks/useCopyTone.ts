import { AppConfig } from '@/src/constants/app-config';
import {
  DEFAULT_COPY_TONE_ID,
  setActiveCopyTone,
  type CopyToneId,
} from '@/src/constants/copy/copyTone';
import { usePreference } from '@/src/hooks/usePreference';
import { useCallback } from 'react';

export type CopyToneState = {
  copyTone: CopyToneId;
  setCopyTone: (tone: CopyToneId) => void;
};

/**
 * Subscribe to the active Wording preference so components re-render immediately
 * when the user switches between Friendly, Playful, Minimal, and Classic.
 */
export function useCopyTone(): CopyToneState {
  const { value: storedCopyTone, setValue: setStoredCopyTone } = usePreference('copyTone');
  const copyTone = storedCopyTone ?? DEFAULT_COPY_TONE_ID;

  const setCopyTone = useCallback(
    (nextTone: CopyToneId) => {
      setActiveCopyTone(nextTone);
      setStoredCopyTone(nextTone);
    },
    [setStoredCopyTone],
  );

  return { copyTone, setCopyTone };
}

/** Reactive shorthand that subscribes to Wording changes and returns the active UI strings. */
export function useAppStrings() {
  useCopyTone();
  return AppConfig.strings;
}
