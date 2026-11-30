import {
  blendColors,
  getContrastRatio,
  getLuminance,
  getReadableColor,
  getWCAGContrastColor,
  withOpacity,
} from '@/src/design-system/colorMath';

const ratio = (foreground: string, background: string) =>
  getContrastRatio(getLuminance(foreground), getLuminance(background));

const channels = (color: string) =>
  [1, 3, 5].map(start => parseInt(color.slice(start, start + 2), 16));

describe('colorMath rgb/rgba safety', () => {
  it('computes finite luminance for hex, 3-digit hex, rgb, rgba, and invalid strings', () => {
    expect(getLuminance('#FFF')).toBeCloseTo(1, 5);
    expect(getLuminance('#FFFFFF')).toBeCloseTo(1, 5);
    expect(getLuminance('rgb(255, 255, 255)')).toBeCloseTo(1, 5);
    expect(getLuminance('rgba(255, 255, 255, 0.5)')).toBeCloseTo(1, 5);
    expect(getLuminance('rgba(10, 10, 12, 0.7)')).toBeGreaterThan(0);
    expect(Number.isNaN(getLuminance('rgba(10, 10, 12, 0.7)'))).toBe(false);
    expect(getLuminance('not-a-color')).toBe(0);
    expect(getLuminance('')).toBe(0);
  });

  it('applies opacity cleanly to hex, rgb, and rgba inputs without NaN', () => {
    expect(withOpacity('#FF0000', 0.5)).toBe('rgba(255, 0, 0, 0.5)');
    expect(withOpacity('#F00', 0.25)).toBe('rgba(255, 0, 0, 0.25)');
    expect(withOpacity('rgb(10, 20, 30)', 0.5)).toBe('rgba(10, 20, 30, 0.5)');
    expect(withOpacity('rgba(10, 20, 30, 0.5)', 0.4)).toBe('rgba(10, 20, 30, 0.2)');
    expect(withOpacity('transparent', 0.5)).toBe('rgba(0, 0, 0, 0)');
    expect(withOpacity('invalid', 0.5)).not.toContain('NaN');
  });

  it('blends hex and rgb/rgba inputs cleanly without NaN', () => {
    expect(blendColors('#FFFFFF', '#000000', 0.5)).toBe('#808080');
    expect(blendColors('rgb(255, 0, 0)', 'rgb(0, 0, 0)', 0.5)).toBe('#800000');
    expect(blendColors('rgba(255, 0, 0, 0.5)', '#000000', 1)).toBe('#800000');
    expect(blendColors('#FFFFFF', 'rgba(0, 0, 0, 0.7)', 0.5)).toBe('#808080');
    expect(blendColors('rgba(0, 0, 0, 0)', '#123456', 1)).toBe('#123456');
    expect(blendColors('invalid', '#123456', 0.5)).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('picks readable WCAG contrast color for rgba backgrounds', () => {
    expect(getWCAGContrastColor('rgba(10, 10, 12, 0.8)', '#FAFAFA', '#111114')).toBe('#FAFAFA');
    expect(getWCAGContrastColor('rgba(250, 250, 252, 0.9)', '#FAFAFA', '#111114')).toBe('#111114');
  });
});

describe('getReadableColor', () => {
  it('preserves an accent that is already readable', () => {
    expect(getReadableColor('#F2994A', '#432D1B')).toBe('#F2994A');
  });

  it('darkens amber on a light tint without replacing its hue with gray', () => {
    const foreground = '#F2994A';
    const background = '#FFF5E5';
    const result = getReadableColor(foreground, background);
    const [red, green, blue] = channels(result);
    const [originalRed, originalGreen, originalBlue] = channels(foreground);
    expect(ratio(result, background)).toBeGreaterThanOrEqual(4.5);
    expect(red).toBeLessThan(originalRed);
    expect(red).toBeGreaterThan(green);
    expect(green).toBeGreaterThan(blue);
    expect((red - green) / (red - blue)).toBeCloseTo(
      (originalRed - originalGreen) / (originalRed - originalBlue),
      1,
    );
  });

  it('lightens a dark blue accent on a dark tint while retaining its hue', () => {
    const background = '#1F2C3D';
    const result = getReadableColor('#203044', background);
    const [red, green, blue] = channels(result);
    expect(ratio(result, background)).toBeGreaterThanOrEqual(4.5);
    expect(red).toBeGreaterThan(0x20);
    expect(blue).toBeGreaterThan(green);
    expect(green).toBeGreaterThan(red);
  });

  it.each(['#000000', '#FFFFFF', '#777777'])(
    'makes a matching foreground readable on %s',
    background => {
      expect(ratio(getReadableColor(background, background), background)).toBeGreaterThanOrEqual(
        4.5,
      );
    },
  );
});
