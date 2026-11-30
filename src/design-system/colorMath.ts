/** Account colors are stored as opaque six-digit hex values. */
export function isValidHexColor(color?: string | null): boolean {
  return typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color);
}

type ParsedRgba = { r: number; g: number; b: number; a: number };

const HEX_3_RE = /^#?([0-9a-f]{3})$/i;
const HEX_6_RE = /^#?([0-9a-f]{6})$/i;
const HEX_8_RE = /^#?([0-9a-f]{8})$/i;
const RGB_RE =
  /^rgba?\(\s*([+-]?(?:\d+\.?\d*|\.\d+))\s*,\s*([+-]?(?:\d+\.?\d*|\.\d+))\s*,\s*([+-]?(?:\d+\.?\d*|\.\d+))(?:\s*,\s*([+-]?(?:\d+\.?\d*|\.\d+)))?\s*\)$/i;

const clampByte = (value: number) => Math.round(Math.max(0, Math.min(255, value)));
const clampUnit = (value: number) => (Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 1);

function parseColor(color: string): ParsedRgba | null {
  if (typeof color !== 'string') return null;
  const trimmed = color.trim();
  if (!trimmed) return null;
  if (trimmed.toLowerCase() === 'transparent') {
    return { r: 0, g: 0, b: 0, a: 0 };
  }

  const hex6 = HEX_6_RE.exec(trimmed);
  if (hex6) {
    const h = hex6[1];
    return {
      r: parseInt(h.slice(0, 2), 16),
      g: parseInt(h.slice(2, 4), 16),
      b: parseInt(h.slice(4, 6), 16),
      a: 1,
    };
  }

  const hex3 = HEX_3_RE.exec(trimmed);
  if (hex3) {
    const h = hex3[1];
    return {
      r: parseInt(h[0] + h[0], 16),
      g: parseInt(h[1] + h[1], 16),
      b: parseInt(h[2] + h[2], 16),
      a: 1,
    };
  }

  const hex8 = HEX_8_RE.exec(trimmed);
  if (hex8) {
    const h = hex8[1];
    return {
      r: parseInt(h.slice(0, 2), 16),
      g: parseInt(h.slice(2, 4), 16),
      b: parseInt(h.slice(4, 6), 16),
      a: parseInt(h.slice(6, 8), 16) / 255,
    };
  }

  const rgb = RGB_RE.exec(trimmed);
  if (rgb) {
    const r = Number(rgb[1]);
    const g = Number(rgb[2]);
    const b = Number(rgb[3]);
    const a = rgb[4] !== undefined ? Number(rgb[4]) : 1;
    if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b) || !Number.isFinite(a)) {
      return null;
    }
    return {
      r: clampByte(r),
      g: clampByte(g),
      b: clampByte(b),
      a: clampUnit(a),
    };
  }

  return null;
}

const channelLuminance = (channel: number) => {
  const srgb = channel / 255;
  return srgb <= 0.03928 ? srgb / 12.92 : Math.pow((srgb + 0.055) / 1.055, 2.4);
};

export function getLuminance(color: string): number {
  const parsed = parseColor(color);
  if (!parsed) return 0;
  return (
    0.2126 * channelLuminance(parsed.r) +
    0.7152 * channelLuminance(parsed.g) +
    0.0722 * channelLuminance(parsed.b)
  );
}

/**
 * Calculates the contrast ratio between two relative luminance values.
 */
export function getContrastRatio(l1: number, l2: number): number {
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Picks the color (from two options) that has the best contrast ratio with the background.
 */
export function getWCAGContrastColor(
  backgroundColor: string,
  lightToken: string,
  darkToken: string,
): string {
  const bgLum = getLuminance(backgroundColor);
  const lightLum = getLuminance(lightToken);
  const darkLum = getLuminance(darkToken);

  const lightRatio = getContrastRatio(bgLum, lightLum);
  const darkRatio = getContrastRatio(bgLum, darkLum);

  return lightRatio >= darkRatio ? lightToken : darkToken;
}

/**
 * Apply opacity to a hex or rgb/rgba color and return an RGBA string.
 */
export function withOpacity(color: string, opacity: number): string {
  const parsed = parseColor(color);
  const clampedOpacity = clampUnit(opacity);
  if (!parsed) {
    return `rgba(0, 0, 0, ${clampedOpacity})`;
  }
  const combinedAlpha = Number((parsed.a * clampedOpacity).toFixed(4));
  return `rgba(${parsed.r}, ${parsed.g}, ${parsed.b}, ${combinedAlpha})`;
}

/**
 * Blends two colors (hex or rgb/rgba) together based on alpha weight.
 * Returns a solid 6-digit hex string.
 */
export function blendColors(fg: string, bg: string, alpha: number): string {
  const parsedFg = parseColor(fg) ?? { r: 0, g: 0, b: 0, a: 1 };
  const parsedBg = parseColor(bg) ?? { r: 0, g: 0, b: 0, a: 1 };
  const effectiveAlpha = clampUnit(alpha) * parsedFg.a;

  const r = Math.round(parsedFg.r * effectiveAlpha + parsedBg.r * (1 - effectiveAlpha));
  const g = Math.round(parsedFg.g * effectiveAlpha + parsedBg.g * (1 - effectiveAlpha));
  const b = Math.round(parsedFg.b * effectiveAlpha + parsedBg.b * (1 - effectiveAlpha));

  const toHex = (n: number) => clampByte(n).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/**
 * Keeps an already-readable foreground; otherwise moves its shade toward black
 * or white until it meets contrast. Blending retains the accent's hue instead
 * of replacing it with a neutral text token. Inputs must be valid hex colors.
 */
export function getReadableColor(
  foreground: string,
  background: string,
  minimumRatio = 4.5,
): string {
  const backgroundLuminance = getLuminance(background);
  const contrast = (color: string) => getContrastRatio(getLuminance(color), backgroundLuminance);
  if (contrast(foreground) >= minimumRatio) return foreground;

  const target = getWCAGContrastColor(background, '#FFFFFF', '#000000');
  let readable = target;
  let lower = 0;
  let upper = 1;
  // Eight bisections match the blend's 8-bit channel precision; keep a passing shade.
  for (let iteration = 0; iteration < 8; iteration++) {
    const weight = (lower + upper) / 2;
    const candidate = blendColors(target, foreground, weight);
    if (contrast(candidate) >= minimumRatio) {
      readable = candidate;
      upper = weight;
    } else {
      lower = weight;
    }
  }
  return readable;
}
