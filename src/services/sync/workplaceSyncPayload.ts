import type { WorkplaceId } from '@/src/types/ids';

export interface SyncWorkplacePayload {
  id: WorkplaceId;
  name: string;
  icon: string;
  defaultCurrencyCode: string;
  createdAt: number;
  updatedAt: number;
}

export interface SyncWorkplaceUpdatePayload {
  workplace: SyncWorkplacePayload;
}

export interface WorkplaceRecordSource {
  id: WorkplaceId;
  name: string;
  icon?: string | null;
  defaultCurrencyCode: string;
  createdAt: Date | number;
  updatedAt: Date | number;
}

function toEpochMs(value: Date | number | null | undefined, fallback: number): number {
  if (value === null || value === undefined) return fallback;
  return typeof value === 'number' ? value : value.getTime();
}

/** Serializes a Workplace row using only Phase 1 sync allowlisted fields. */
export function serializeSyncWorkplace(
  workplace: WorkplaceRecordSource,
  fallbackNow = Date.now(),
): SyncWorkplacePayload {
  return {
    id: workplace.id,
    name: workplace.name,
    icon: workplace.icon || 'briefcase',
    defaultCurrencyCode: workplace.defaultCurrencyCode,
    createdAt: toEpochMs(workplace.createdAt, fallbackNow),
    updatedAt: toEpochMs(workplace.updatedAt, fallbackNow),
  };
}
