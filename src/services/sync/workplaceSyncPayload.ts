import type { SyncWorkplacePayload } from '@/src/domain/sync/rows';
import { requiredEpochMs } from '@/src/services/sync/payloadUtils';
import type { WorkplaceId } from '@/src/types/ids';
export type { SyncWorkplacePayload } from '@/src/domain/sync/rows';

interface WorkplaceRecordSource {
  id: WorkplaceId;
  name: string;
  icon?: string | null;
  defaultCurrencyCode: string;
  createdAt: Date | number;
  updatedAt: Date | number;
}

/** Serializes a Workplace row using only Phase 1 sync allowlisted fields. */
export function serializeSyncWorkplace(workplace: WorkplaceRecordSource): SyncWorkplacePayload {
  return {
    id: workplace.id,
    name: workplace.name,
    icon: workplace.icon || 'briefcase',
    defaultCurrencyCode: workplace.defaultCurrencyCode,
    createdAt: requiredEpochMs(workplace.createdAt, 'workplace.createdAt'),
    updatedAt: requiredEpochMs(workplace.updatedAt, 'workplace.updatedAt'),
  };
}
