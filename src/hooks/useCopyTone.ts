import { AppConfig } from '@/src/constants/app-config';
import { DEFAULT_COPY_TONE_ID, type CopyToneId } from '@/src/constants/copy/copyTone';
import { usePreference } from '@/src/hooks/usePreference';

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

  return { copyTone, setCopyTone: setStoredCopyTone };
}

/** Reactive shorthand that subscribes to Wording changes and returns the active UI strings. */
export function useAppStrings() {
  useCopyTone();
  return AppConfig.strings;
}
