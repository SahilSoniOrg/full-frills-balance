import { CLOUD_ACCOUNT_STRINGS } from '@/src/constants/copy/domains/cloudAccountStrings';
import type { SyncMode, SyncPausedReason } from '@/src/services/sync';

export interface SyncPausedSubtitleInput {
  syncMode: SyncMode;
  syncPausedReason: SyncPausedReason;
  lastSyncedAt: number | null;
  /** When set, prefixed before status segments (e.g. currency on Cloud Account rows). */
  prefix?: string;
}

/** Shared subtitle for sync pause reason + last-synced timestamp (Workplace + Cloud Account). */
export function formatSyncPausedSubtitle(input: SyncPausedSubtitleInput): string {
  const parts: string[] = [];
  if (input.prefix) parts.push(input.prefix);

  if (input.syncPausedReason === 'deletion_pending') {
    parts.push(CLOUD_ACCOUNT_STRINGS.deletionPendingStatusLabel);
  } else if (input.syncPausedReason === 'cloud_expired') {
    parts.push(CLOUD_ACCOUNT_STRINGS.cloudExpiredStatusLabel);
  } else if (input.syncMode === 'off') {
    parts.push(CLOUD_ACCOUNT_STRINGS.syncOffStatusLabel);
  } else if (input.syncPausedReason === 'auth_required') {
    parts.push(CLOUD_ACCOUNT_STRINGS.authRequiredToSync);
  } else if (input.syncPausedReason === 'incarnation_mismatch') {
    parts.push(CLOUD_ACCOUNT_STRINGS.cloudIncarnationMismatchStatusLabel);
  } else if (!input.prefix) {
    parts.push(CLOUD_ACCOUNT_STRINGS.synced);
  }

  if (input.lastSyncedAt !== null) {
    parts.push(CLOUD_ACCOUNT_STRINGS.lastSyncedLabel(new Date(input.lastSyncedAt).toLocaleString()));
  } else {
    parts.push(CLOUD_ACCOUNT_STRINGS.neverSyncedLabel);
  }

  return parts.join(' · ');
}
