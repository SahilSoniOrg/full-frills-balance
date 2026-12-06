import { SyncContractValidationError } from './validation';

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function record(value: unknown, label: string): Record<string, unknown> {
  if (!isRecord(value)) throw new SyncContractValidationError(`Expected object for ${label}`);
  return value;
}

/** Plain copy of a sync object. Rejects arrays and null. */
export function wireObject(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) throw new SyncContractValidationError('Expected sync object');
  return Object.fromEntries(Object.entries(value));
}

function readString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

export function string(value: unknown, label: string): string {
  const result = readString(value);
  if (result === undefined) throw new SyncContractValidationError(`Expected string for ${label}`);
  return result;
}

export function wireString(value: unknown): string {
  const result = readString(value);
  if (!result) throw new SyncContractValidationError('Expected sync string');
  return result;
}

export function id(value: unknown, label: string): string {
  const result = string(value, label);
  if (!result.trim().length) {
    throw new SyncContractValidationError(`Expected nonempty ID for ${label}`);
  }
  return result;
}

export function number(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new SyncContractValidationError(`Expected finite number for ${label}`);
  }
  return value;
}

function nonnegativeSafeInteger(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

export function timestamp(value: unknown, label: string): number {
  const result = number(value, label);
  if (nonnegativeSafeInteger(result) === undefined) {
    throw new SyncContractValidationError(`Expected nonnegative integer for ${label}`);
  }
  return result;
}

export function integer(value: unknown): number {
  const result = nonnegativeSafeInteger(value);
  if (result === undefined)
    throw new SyncContractValidationError('Expected nonnegative sync integer');
  return result;
}

export function positiveInteger(value: unknown): number {
  const result = integer(value);
  if (!result) throw new SyncContractValidationError('Expected positive sync integer');
  return result;
}

export function nullable<T>(
  value: unknown,
  label: string,
  parse: (value: unknown, label: string) => T,
): T | null {
  return value == null ? null : parse(value, label);
}

export function oneOf<T extends string>(value: unknown, label: string, values: readonly T[]): T {
  const match = values.find(item => item === value);
  if (match === undefined) throw new SyncContractValidationError(`Invalid value for ${label}`);
  return match;
}

export function boolean(value: unknown, label: string): boolean {
  if (typeof value !== 'boolean') {
    throw new SyncContractValidationError(`Expected boolean for ${label}`);
  }
  return value;
}

function readArray(value: unknown): unknown[] | undefined {
  return Array.isArray(value) ? value : undefined;
}

export function array<T>(
  value: unknown,
  label: string,
  decode: (value: unknown, label: string) => T,
): T[] {
  const items = readArray(value);
  if (!items) throw new SyncContractValidationError(`Expected array for ${label}`);
  return items.map((entry, index) => decode(entry, `${label}[${index}]`));
}

export function wireArray<T>(value: unknown, decode: (entry: unknown) => T): T[] {
  const items = readArray(value);
  if (!items) throw new SyncContractValidationError('Expected sync array');
  return items.map(decode);
}
