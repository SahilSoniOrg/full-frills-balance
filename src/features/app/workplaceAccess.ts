import type { WorkplaceSyncStateRecord } from '@/src/domain/sync/outboxState';

import type { WorkplaceAccess } from '@/src/contexts/WorkplaceAccessContext';
export type { WorkplaceAccess } from '@/src/contexts/WorkplaceAccessContext';

/** A legacy cloud link without an owner is never attributed to the current account. */
export function workplaceAccess(
  state: WorkplaceSyncStateRecord | undefined,
  accountId: string | null | undefined,
  accountError = false,
): WorkplaceAccess {
  if (!state?.cloudWorkplaceId && !state?.hasPendingPublish && !state?.cloudAccountUserId)
    return 'allowed';
  if (!state.cloudAccountUserId) return 'owner_unknown';
  if (accountError) return 'account_error';
  if (accountId === undefined) return 'checking';
  if (accountId === null) return 'signed_out';
  return state.cloudAccountUserId === accountId ? 'allowed' : 'account_mismatch';
}
