export const CopyToneIds = {
  FRIENDLY: 'friendly',
  PLAYFUL: 'playful',
  MINIMAL: 'minimal',
  CLASSIC: 'classic',
} as const;

export type CopyToneId = (typeof CopyToneIds)[keyof typeof CopyToneIds];

export const DEFAULT_COPY_TONE_ID: CopyToneId = CopyToneIds.FRIENDLY;

export const COPY_TONE_ORDER: readonly CopyToneId[] = [
  CopyToneIds.FRIENDLY,
  CopyToneIds.PLAYFUL,
  CopyToneIds.MINIMAL,
  CopyToneIds.CLASSIC,
];

export function isCopyToneId(value: unknown): value is CopyToneId {
  return (
    value === CopyToneIds.FRIENDLY ||
    value === CopyToneIds.PLAYFUL ||
    value === CopyToneIds.MINIMAL ||
    value === CopyToneIds.CLASSIC
  );
}

let activeCopyTone: CopyToneId = DEFAULT_COPY_TONE_ID;

export function getActiveCopyTone(): CopyToneId {
  return activeCopyTone;
}

export function setActiveCopyTone(nextTone: CopyToneId): void {
  if (activeCopyTone === nextTone) return;
  activeCopyTone = nextTone;
}
