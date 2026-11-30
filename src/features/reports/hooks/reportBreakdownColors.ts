/**
 * Assigns chart breakdown colors to items. Preserves explicit item `color`
 * (e.g., custom per-account accent) when present, otherwise takes the next colour from the
 * theme's categorical palette, cycling if there are more items than colours.
 */
export function colorizeBreakdownItems<T extends { color?: string }>(
  items: readonly T[],
  palette: readonly string[],
): (T & { color: string })[] {
  return items.map((item, index) => ({
    ...item,
    color: item.color || palette[index % palette.length],
  }));
}
