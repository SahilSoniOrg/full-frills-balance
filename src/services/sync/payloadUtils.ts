import { SyncContractValidationError } from '@/src/services/sync/contracts';

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function toEpochMs(value: Date | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  return typeof value === 'number' ? value : value.getTime();
}

/** Requires a real epoch. Missing or non-finite values are contract errors, never "now". */
export function requiredEpochMs(value: Date | number | null | undefined, label: string): number {
  const epoch = toEpochMs(value);
  if (epoch === null || !Number.isFinite(epoch)) {
    throw new SyncContractValidationError(`Missing or invalid timestamp for ${label}`);
  }
  return epoch;
}
