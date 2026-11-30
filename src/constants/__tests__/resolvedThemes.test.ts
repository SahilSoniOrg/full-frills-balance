import { ThemeSchemes } from '@/src/constants/design-tokens';
import { readFileSync } from 'fs';
import { join } from 'path';

// Pins every resolved colour of every theme in both modes. A colour change must be
// deliberate: regenerate the fixture only when the change is intended.
const FIXTURE_PATH = join(__dirname, '__fixtures__', 'resolvedThemes.json');

const sortKeys = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map(key => [key, sortKeys((value as Record<string, unknown>)[key])]),
    );
  }
  return value;
};

describe('resolved theme schemes', () => {
  it('match the committed fixture for every theme and mode', () => {
    const fixture = JSON.parse(readFileSync(FIXTURE_PATH, 'utf8'));
    expect(sortKeys(ThemeSchemes)).toEqual(fixture);
  });
});
