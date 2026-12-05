export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function toEpochMs(value: Date | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  return typeof value === 'number' ? value : value.getTime();
}

export function requiredEpochMs(value: Date | number | null | undefined, fallback: number): number {
  return toEpochMs(value) ?? fallback;
}
