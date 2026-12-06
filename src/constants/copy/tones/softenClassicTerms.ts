const REPLACEMENTS: readonly [RegExp, string][] = [
  [/\bworkplaces\b/gi, 'spaces'],
  [/\bworkplace\b/gi, 'space'],
  [/\bjournals\b/gi, 'transactions'],
  [/\bjournal\b/gi, 'transaction'],
  [/\baudit\s+logs\b/gi, 'change history'],
  [/\baudit\s+log\b/gi, 'change history'],
  [/\baudit\s+history\b/gi, 'change history'],
  [/\baudit\s+archive\b/gi, 'change history'],
  [/\bbooks\b/gi, 'records'],
  [/\bmatchers\b/gi, 'rules'],
  [/\bmatcher\b/gi, 'rule'],
  [/\boccurrences\b/gi, 'postings'],
  [/\boccurrence\b/gi, 'posting'],
];

/** Friendly wording for classic sync copy. Keeps the same structure and meaning. */
function softenText(text: string): string {
  return REPLACEMENTS.reduce((current, [pattern, replacement]) => {
    pattern.lastIndex = 0;
    return current.replace(pattern, match => {
      const next = replacement.toLowerCase();
      return match[0] === match[0].toUpperCase() ? next[0].toUpperCase() + next.slice(1) : next;
    });
  }, text);
}

/** Rewrites classic terms inside a copy branch so non-classic tones stay jargon-free. */
export function softenCopy<T>(value: T): T {
  if (typeof value === 'string') return softenText(value) as T;
  if (typeof value === 'function') {
    const original = value as (...args: unknown[]) => unknown;
    return ((...args: unknown[]) => {
      const result = original(...args);
      return typeof result === 'string' ? softenText(result) : softenCopy(result);
    }) as T;
  }
  if (Array.isArray(value)) return value.map(item => softenCopy(item)) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, entry]) => [
        key,
        softenCopy(entry),
      ]),
    ) as T;
  }
  return value;
}
