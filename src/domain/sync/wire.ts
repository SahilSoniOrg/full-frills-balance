import { z } from 'zod';

export class SyncContractValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SyncContractValidationError';
  }
}

export type SyncErrorCode =
  | 'not_configured'
  | 'auth_required'
  | 'device_not_enrolled'
  | 'installation_revoked'
  | 'access_denied'
  | 'disclosure_required'
  | 'already_published'
  | 'already_local'
  | 'deletion_pending'
  | 'deletion_expired'
  | 'publish_in_progress'
  | 'conflict_not_found'
  | 'conflict_invariant';

export class SyncError extends Error {
  readonly code: SyncErrorCode;
  readonly deletionExpiresAt: number | null;

  constructor(
    code: SyncErrorCode,
    message: string,
    options?: { deletionExpiresAt?: number | null },
  ) {
    super(message);
    this.name = 'SyncError';
    this.code = code;
    this.deletionExpiresAt = options?.deletionExpiresAt ?? null;
  }
}

export function isSyncError(error: unknown, ...codes: SyncErrorCode[]): error is SyncError {
  return error instanceof SyncError && (codes.length === 0 || codes.includes(error.code));
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

export const zUuid = z.string().regex(UUID_PATTERN, 'Invalid UUID');
export const zNonEmptyString = z.string().refine(value => value.trim().length > 0, {
  message: 'Expected nonempty string',
});
export const zFiniteNumber = z.number().refine(Number.isFinite, {
  message: 'Expected finite number',
});
export const zNonNegativeInt = zFiniteNumber.refine(
  value => Number.isSafeInteger(value) && value >= 0,
  { message: 'Expected nonnegative safe integer' },
);
export const zPositiveInt = zNonNegativeInt.refine(value => value >= 1, {
  message: 'Expected positive integer',
});
export const zTimestamp = zNonNegativeInt;

export function zBrandedId<T extends string>(brand: (value: string) => T) {
  return zNonEmptyString.transform(brand);
}

export function parseWithSchema<T>(schema: z.ZodType<T>, value: unknown, label: string): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    const issue = result.error.issues[0];
    const path = issue?.path?.length ? `.${issue.path.join('.')}` : '';
    throw new SyncContractValidationError(
      `Invalid ${label}${path}: ${issue?.message ?? 'validation failed'}`,
    );
  }
  return result.data;
}
