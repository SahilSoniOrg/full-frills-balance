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
  | 'access_denied'
  | 'disclosure_required'
  | 'already_published'
  | 'already_local'
  | 'deletion_pending'
  | 'deletion_expired'
  | 'incarnation_mismatch'
  | 'pending_publish_user_mismatch'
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

export function object(value: unknown, label = 'sync response'): Record<string, unknown> {
  if (!isRecord(value)) throw new SyncContractValidationError(`Expected object for ${label}`);
  return value;
}

export const record = object;

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

export function uuid(value: unknown, label = 'sync UUID'): string {
  if (!isUuid(value)) throw new SyncContractValidationError(`Invalid ${label}`);
  return value;
}

export function string(value: unknown, label = 'sync string'): string {
  if (typeof value !== 'string')
    throw new SyncContractValidationError(`Expected string for ${label}`);
  return value;
}

export function nonEmptyString(value: unknown, label = 'sync string'): string {
  const result = string(value, label);
  if (!result.trim())
    throw new SyncContractValidationError(`Expected nonempty string for ${label}`);
  return result;
}

export function number(value: unknown, label = 'sync number'): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new SyncContractValidationError(`Expected finite number for ${label}`);
  }
  return value;
}

export function integer(value: unknown, label = 'sync integer'): number {
  const result = number(value, label);
  if (!Number.isSafeInteger(result) || result < 0) {
    throw new SyncContractValidationError(`Expected nonnegative safe integer for ${label}`);
  }
  return result;
}

export function signedInteger(value: unknown, label = 'sync integer'): number {
  const result = number(value, label);
  if (!Number.isSafeInteger(result)) {
    throw new SyncContractValidationError(`Expected safe integer for ${label}`);
  }
  return result;
}

export function positiveInteger(value: unknown, label = 'sync integer'): number {
  const result = integer(value, label);
  if (result < 1) throw new SyncContractValidationError(`Expected positive integer for ${label}`);
  return result;
}

export function timestamp(value: unknown, label = 'sync timestamp'): number {
  return integer(value, label);
}

export function boolean(value: unknown, label = 'sync boolean'): boolean {
  if (typeof value !== 'boolean')
    throw new SyncContractValidationError(`Expected boolean for ${label}`);
  return value;
}

export function nullable<T>(
  value: unknown,
  label: string,
  parse: (value: unknown, label: string) => T,
): T | null {
  return value == null ? null : parse(value, label);
}

export function requiredNullable<T>(
  row: Record<string, unknown>,
  key: string,
  label: string,
  parse: (value: unknown, label: string) => T,
): T | null {
  if (!(key in row)) throw new SyncContractValidationError(`Missing ${label}`);
  return nullable(row[key], label, parse);
}

export function oneOf<const T extends readonly string[]>(
  value: unknown,
  label: string,
  choices: T,
): T[number] {
  if (typeof value === 'string' && choices.includes(value)) return value;
  throw new SyncContractValidationError(`Invalid value for ${label}`);
}

export function array<T>(
  value: unknown,
  label: string,
  parse: (value: unknown, label: string) => T,
): T[] {
  if (!Array.isArray(value)) throw new SyncContractValidationError(`Expected array for ${label}`);
  return value.map((item, index) => parse(item, `${label}[${index}]`));
}
