/** Recursively widens literal string types so alternate tones share structural compatibility. */
export type WidenedCopy<T> = T extends string
  ? string
  : T extends (...args: infer A) => infer R
    ? (...args: A) => WidenedCopy<R>
    : T extends readonly (infer U)[]
      ? readonly WidenedCopy<U>[]
      : T extends object
        ? { readonly [K in keyof T]: WidenedCopy<T[K]> }
        : T;

/** Deep partial override shape preserving interpolation function signatures and array shapes. */
export type CopyOverrides<T> = {
  readonly [K in keyof T]?: T[K] extends (...args: never[]) => unknown
    ? T[K]
    : T[K] extends readonly unknown[]
      ? T[K]
      : T[K] extends object
        ? CopyOverrides<T[K]>
        : T[K];
};

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    typeof value !== 'function'
  );
}

/** Deeply merges sparse tone overrides onto a complete base copy catalog. */
export function deepMergeCopy<T extends object>(base: T, overrides: CopyOverrides<T>): T {
  const result: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  const overrideRecord = overrides as Record<string, unknown>;

  for (const key of Object.keys(overrideRecord)) {
    const overrideValue = overrideRecord[key];
    if (overrideValue === undefined) continue;

    const baseValue = result[key];
    if (isPlainRecord(baseValue) && isPlainRecord(overrideValue)) {
      result[key] = deepMergeCopy(baseValue, overrideValue);
    } else {
      result[key] = overrideValue;
    }
  }

  return result as T;
}

/**
 * Wraps a branch selector in a recursive Proxy that always resolves against the active copy tone.
 * Preserves existing static imports (`AppConfig.strings`, `ONBOARDING_STRINGS`, etc.) without
 * requiring a restart when the user switches Wording in Settings.
 */
export function createLiveCopyProxy<T extends object>(selectBranch: () => T): T {
  const childProxies = new Map<PropertyKey, unknown>();

  return new Proxy({} as T, {
    get(_target, prop) {
      const branch = selectBranch();
      const value = Reflect.get(branch, prop);
      if (isPlainRecord(value)) {
        let child = childProxies.get(prop);
        if (!child) {
          child = createLiveCopyProxy(() => {
            const currentBranch = selectBranch();
            return Reflect.get(currentBranch, prop) as Record<string, unknown>;
          });
          childProxies.set(prop, child);
        }
        return child;
      }
      return value;
    },
    has(_target, prop) {
      return prop in selectBranch();
    },
    ownKeys() {
      return Reflect.ownKeys(selectBranch());
    },
    getOwnPropertyDescriptor(_target, prop) {
      const branch = selectBranch();
      if (!(prop in branch)) return undefined;
      return {
        configurable: true,
        enumerable: true,
        writable: false,
        value: Reflect.get(branch, prop),
      };
    },
  });
}
