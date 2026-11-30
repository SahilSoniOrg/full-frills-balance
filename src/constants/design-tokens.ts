/**
 * Design Tokens — Full Frills Balance design system
 * Default theme: Deep Space (mint on obsidian). Ivy, Editorial, and Gold Obsidian are alternates.
 * Clean, minimal, and opinionated. See UIContext defaults (themeId / fontId).
 *
 * ========================================
 * DESIGN SYSTEM PRINCIPLES (BINDING)
 * ========================================
 *
 * 1. Opinionated over flexible
 *    - Components should have strong defaults
 *    - If a prop or variant doesn't have a clear, current product use case, it should not exist
 *    - We prefer duplication over premature abstraction
 *
 * 2. Semantic over literal
 *    - No raw hex colors, rgba values, or ad-hoc color logic anywhere
 *    - All colors must come from semantic tokens (e.g. surface, textSecondary, asset, expense)
 *    - Same applies to spacing, typography, radius, elevation
 *
 * 3. Visual consistency > developer convenience
 *    - It should be harder to do the "wrong" thing than the "right" thing
 *    - If something feels annoying to use, that's a signal to simplify the API, not bypass it
 *
 * ========================================
 * THEME CONSUMPTION BEST PRACTICE
 * ========================================
 *
 * Use the `useTheme()` hook from `@/hooks/use-theme` for theme access:
 *
 * ```tsx
 * import { useTheme } from '@/hooks/use-theme';
 *
 * const MyComponent = () => {
 *   const { theme } = useTheme();
 *   return <View style={{ backgroundColor: theme.background }} />;
 * };
 * ```
 *
 * Note: Core components accept an optional `themeMode` prop for the design
 * preview screen only. Normal app code should NOT pass themeMode explicitly.
 *
 * ========================================
 * DESIGN PREVIEW SCREEN RULES
 * ========================================
 *
 * The design preview is the visual source of truth.
 *
 * Rules:
 * - ZERO hardcoded colors or magic numbers
 * - It must consume the design system exactly like the app does
 * - No inline theme conditionals
 * - No "just for demo" styling shortcuts
 * - If it looks wrong here, it is wrong everywhere
 *
 * Purpose:
 * - Visual regression detection
 * - Taste alignment (does this match the active theme?)
 * - Sanity check for future changes
 *
 * It is NOT:
 * - A Storybook
 * - An exhaustive prop showcase
 * - A playground for theoretical variants
 *
 * Only combinations we actually intend to use should appear there.
 *
 * ========================================
 * COMPONENT DESIGN RULES
 * ========================================
 *
 * Base components (AppText, AppCard, AppButton, ListRow, Badge, Divider):
 *
 * - Must encode visual identity
 * - Must be hard to misuse
 * - Must stay small and strict
 * - No variant explosion
 * - No layout primitives (Stack, Box, Flex, etc.)
 *
 * If a component needs more than ~5 meaningful props, it's probably wrong.
 *
 * ========================================
 * MIGRATION STRATEGY
 * ========================================
 *
 * - New UI must use the design system
 * - Existing screens migrate only when touched for feature or bug work
 * - No mass refactors "just to migrate"
 * - No visual churn without user-facing benefit
 *
 * ========================================
 * CHANGE POLICY
 * ========================================
 *
 * - Add a named semantic token when a real use needs a colour the theme doesn't
 *   name, rather than deriving it ad hoc (withOpacity, blend, mode checks)
 * - Every theme defines every token, in light and dark, at readable contrast
 * - No new component variants or props without a concrete use case
 * - Any proposed change must improve the design preview screen
 *
 * ========================================
 * DESIGN TOKENS
 * ========================================
 */

import { Platform } from 'react-native';
import { blendColors, getReadableColor, withOpacity } from '@/src/design-system/colorMath';

// === SPACING SCALE ===
// Based on 4px grid system for consistency
export const Spacing = {
  none: 0, // No spacing
  xs: 4, // 0.25rem
  sm: 8, // 0.5rem
  md: 12, // 0.75rem
  lg: 16, // 1rem
  xl: 20, // 1.25rem
  xxl: 24, // 1.5rem
  xxxl: 32, // 2rem
  xxxxl: 40, // 2.5rem
  full: 9999, // Circular elements
};

// === OPACITY SCALE ===
// Consistent transparency for overlays and semantic highlights
export const Opacity = {
  none: 0,
  ghost: 0.02, // Ultra-subtle highlights / ghost layers
  selection: 0.05, // Selection highlights
  shadow: 0.08, // Subtle shadows / depth glows
  hover: 0.1, // Hover states
  soft: 0.15, // Secondary surfaces
  active: 0.2, // Active states / whisper borders
  muted: 0.3, // Placeholders, disabled states
  medium: 0.5, // Overlays, inactive tabs
  heavy: 0.7, // Modal backdrops
  strong: 0.8, // Forceful but translucent surfaces
  high: 0.9, // Near-solid highlights
  subtle: 0.98, // Near-opaque decisive surfaces
  solid: 1,
} as const;

export const BorderWidth = {
  thin: 1,
  medium: 2,
  focus: 2.5,
} as const;

// === TRANSFORM SCALE ===
// Geometric scale factors (not opacity). Keep press feel here — do not reuse Opacity.
export const Scale = {
  identity: 1,
  /** Shared chrome / card press shrink. */
  press: 0.98,
  /** Full-width rows and list items: barely-there press shrink. */
  pressSubtle: 0.99,
} as const;

// === SIZE SCALE ===
// For consistent sizing across components
export const Size = {
  // Base scale
  xs: 16, // Small icons, compact elements
  sm: 20, // Small icons
  md: 24, // Medium icons, touch targets
  lg: 32, // Large icons
  xl: 40, // Extra large icons
  xxl: 48, // Extra extra large icons
  fab: 64, // Main FAB size
  xxs: 12, // Micro icons / indicators

  // Button sizes
  buttonSm: 32,
  buttonMd: 44,
  buttonLg: 52,
  buttonXl: 60,

  // Compact journal controls (amount field, segmented type, rate row)
  controlCompact: 38,
  fieldNarrow: 72,
  fieldAmount: 96,
  typeIconWidth: 108,
  calculatorPreview: 126,

  // Input sizes
  inputMd: 48,
  textareaHeight: 80,

  // Icon sizes (semantic)
  iconXs: 16,
  iconSm: 20,
  iconMd: 24,
  iconLg: 28,

  // Avatar sizes
  avatarSm: 32,
  avatarMd: 48,
  avatarLg: 64,
  avatarXl: 100,

  appearancePreviewHeight: 86,

  // Touch targets (minimum 44pt for accessibility)
  touchTarget: 44,
  touchTargetLg: 48,
  /** Minimum height of a tappable list row (ListRow). */
  rowMin: 40,

  // Header/Navigation
  headerHeight: 64,
  navBarButton: 44,

  // Card minimums
  cardMinWidth: 160,
} as const;

// === THEME ID ===
export const ThemeIds = {
  DEEP_SPACE: 'deep-space',
  IVY: 'ivy',
  EDITORIAL: 'editorial',
  GOLD_OBSIDIAN: 'gold-obsidian',
} as const;

export type ThemeId = (typeof ThemeIds)[keyof typeof ThemeIds];

// === FONT ID ===
export const FontIds = {
  DEEP_SPACE: 'deep-space',
  IVY: 'ivy',
  EDITORIAL: 'editorial',
} as const;

export type FontId = (typeof FontIds)[keyof typeof FontIds];

// === TYPOGRAPHY SCALE ===
// Default pairing: Instrument Sans + DM Serif Display (Deep Space font scheme)
export const Typography = {
  // Font families
  fonts: {
    regular: 'InstrumentSans-Regular',
    medium: 'InstrumentSans-Medium',
    semibold: 'InstrumentSans-SemiBold',
    bold: 'InstrumentSans-Bold',
    heading: 'DMSerifDisplay-Regular',
    subheading: 'InstrumentSans-SemiBold',
  },

  // Font sizes
  sizes: {
    xs: 12, // Small labels, captions
    sm: 14, // Secondary text, form labels
    base: 16, // Body text, standard content
    lg: 18, // Important text, section headers
    xl: 20, // Card titles, screen headers
    xxl: 24, // Large headers
    xxxl: 32, // Hero titles
    jumbo: 48, // Sub-hero amounts
    hero: 72, // Massive financial amounts
  },

  // Line heights for readability
  // Matched per Content Character Counter (micro <30 chars → 1.2, short-form 30-80 → 1.3,
  // paragraph 80-300 → 1.5, long-form 300+ → 1.7).
  // Caption (12px micro-copy) uses tight; body (16px) gets normal for comfortable short-form;
  // explanatory content gets relaxed.
  lineHeights: {
    tight: 1.2,
    normal: 1.5,
    relaxed: 1.7,
  },

  // Letter spacing for clean typography
  letterSpacing: {
    tight: -0.5,
    normal: 0,
    wide: 0.5,
  },

  // Stable role metrics across themes. Display faces carry titles;
  // the selected sans carries sections, controls, and financial data.
  roles: {
    caption: { fontSize: 12, lineHeight: 16, letterSpacing: 0 },
    // Uppercase section label: caption size (above the 11pt floor) with open tracking.
    overline: { fontSize: 12, lineHeight: 16, letterSpacing: 1, textTransform: 'uppercase' },
    bodySmall: { fontSize: 14, lineHeight: 20, letterSpacing: 0 },
    body: { fontSize: 16, lineHeight: 24, letterSpacing: 0 },
    bodyLarge: { fontSize: 18, lineHeight: 26, letterSpacing: 0 },
    subheading: { fontSize: 18, lineHeight: 24, letterSpacing: -0.2 },
    heading: { fontSize: 20, lineHeight: 26, letterSpacing: -0.3 },
    xl: { fontSize: 24, lineHeight: 32, letterSpacing: -0.3 },
    title: { fontSize: 32, lineHeight: 40, letterSpacing: -0.4 },
    hero: { fontSize: 72, lineHeight: 86, letterSpacing: -0.8 },
  },

  // Android-specific fixes for custom fonts
  androidDefaults: Platform.select({
    android: {
      includeFontPadding: false,
      textBreakStrategy: 'simple' as const,
    },
    default: {},
  }),
} as const;

// === FONT SCHEMES ===

export interface FontTheme {
  regular: string;
  medium: string;
  semibold: string;
  bold: string;
  heading: string;
  subheading: string;
  /** Optional data family when the UI face lacks tabular figures. */
  numeric?: Pick<FontTheme, 'regular' | 'medium' | 'semibold' | 'bold'>;
}

const DeepSpaceFonts: FontTheme = {
  regular: 'InstrumentSans-Regular',
  medium: 'InstrumentSans-Medium',
  semibold: 'InstrumentSans-SemiBold',
  bold: 'InstrumentSans-Bold',
  heading: 'DMSerifDisplay-Regular',
  subheading: 'InstrumentSans-SemiBold',
};

const IvyFonts: FontTheme = {
  regular: 'Raleway-Regular',
  medium: 'Raleway-Medium',
  semibold: 'Raleway-SemiBold',
  bold: 'Raleway-Bold',
  heading: 'Raleway-Bold', // Ivy uses Sans for headings too
  subheading: 'Raleway-SemiBold',
  numeric: {
    regular: 'Inter-Regular',
    medium: 'Inter-Medium',
    semibold: 'Inter-SemiBold',
    bold: 'Inter-Bold',
  },
};

const EditorialFonts: FontTheme = {
  regular: 'Inter-Regular',
  medium: 'Inter-Medium',
  semibold: 'Inter-SemiBold',
  bold: 'Inter-Bold',
  heading: 'CrimsonText-Regular',
  subheading: 'Inter-SemiBold',
};

export const FontSchemes: Record<FontId, FontTheme> = {
  [FontIds.DEEP_SPACE]: DeepSpaceFonts,
  [FontIds.IVY]: IvyFonts,
  [FontIds.EDITORIAL]: EditorialFonts,
};

export const getFontTheme = (fontId: FontId): FontTheme => {
  return FontSchemes[fontId] || FontSchemes[FontIds.DEEP_SPACE];
};

export interface ElevationStyle {
  elevation: number;
  boxShadow: string;
  shadowColor: string;
  shadowOffset: { width: number; height: number };
  shadowOpacity: number;
  shadowRadius: number;
}

// === RADIUS & ELEVATION ===
// Subtle, consistent shadows and rounded corners
export const Shape = {
  radius: {
    none: 0,
    xs: 4,
    sm: 8,
    md: 12,
    lg: 16,
    xl: 20,
    xxl: 24,
    xxxl: 32,
    full: 9999,
  },
} as const;

export type RadiusScale = Record<RadiusKey, number>;
export type SpacingScale = Record<SpacingKey, number>;

export interface ElevationMetric {
  elevation: number;
  offsetY: number;
  radius: number;
  opacity: number;
}

export type ElevationOverride = Partial<ElevationMetric>;

export interface ThemeTokenOverrides {
  /** Override individual radius tokens (defaults to `Shape.radius`). */
  radius?: Partial<RadiusScale>;
  /** Multiplier applied to spacing scale tokens (`xs`..`xxxxl`). Defaults to 1. */
  spacingDensity?: number;
  /** Explicit spacing overrides applied after `spacingDensity`. */
  spacing?: Partial<SpacingScale>;
  /** Tune elevation metrics per level (defaults to `DEFAULT_ELEVATION_SPECS`). */
  elevation?: Partial<Record<ElevationKey, ElevationOverride>>;
}

export interface ResolvedThemeDesign {
  radius: RadiusScale;
  spacing: SpacingScale;
  spacingDensity: number;
  elevation: Record<ElevationKey, ElevationMetric>;
}

/**
 * Lift levels as Android `elevation`. Shadow colour is a theme role, so the full style
 * comes from `getElevationStyle(theme, level)`.
 */
export const ElevationLevels = {
  none: 0,
  sm: 1,
  md: 3,
  lg: 6,
  /** Floating selection summary / action bars (top or bottom edge). */
  selection: 14,
} as const;

export type ElevationKey = keyof typeof ElevationLevels;

export const DEFAULT_ELEVATION_SPECS: Record<ElevationKey, ElevationMetric> = {
  none: { elevation: ElevationLevels.none, offsetY: 0, radius: 0, opacity: 0 },
  sm: { elevation: ElevationLevels.sm, offsetY: 1, radius: 2, opacity: Opacity.selection },
  md: { elevation: ElevationLevels.md, offsetY: 2, radius: 4, opacity: Opacity.shadow },
  lg: { elevation: ElevationLevels.lg, offsetY: 4, radius: 8, opacity: Opacity.hover },
  selection: {
    elevation: ElevationLevels.selection,
    offsetY: 10,
    radius: 28,
    opacity: Opacity.active,
  },
};

/** Resolves a lift level to a complete cross-platform style using the theme's shadow roles. */
export function getElevationStyle(
  theme: Theme,
  level: ElevationKey,
  elevationSpecs: Record<ElevationKey, ElevationMetric> = DEFAULT_ELEVATION_SPECS,
): ElevationStyle {
  const metric = elevationSpecs[level];
  if (level === 'none' || (metric.elevation === 0 && metric.radius === 0 && metric.opacity === 0)) {
    return {
      elevation: 0,
      boxShadow: 'none',
      shadowColor: 'transparent',
      shadowOffset: { width: 0, height: 0 },
      shadowOpacity: 0,
      shadowRadius: 0,
    };
  }
  if (level === 'selection') {
    return {
      elevation: metric.elevation,
      boxShadow: `0px ${metric.offsetY}px ${metric.radius}px 2px ${theme.selectionShadow}, 0px 3px 10px 0px ${theme.selectionShadowSoft}`,
      shadowColor: theme.shadow,
      shadowOffset: { width: 0, height: metric.offsetY },
      shadowOpacity: metric.opacity,
      shadowRadius: Math.round(metric.radius / 2),
    };
  }
  return {
    elevation: metric.elevation,
    boxShadow: `0px ${metric.offsetY}px ${metric.radius}px ${withOpacity(theme.shadow, metric.opacity)}`,
    shadowColor: theme.shadow,
    shadowOffset: { width: 0, height: metric.offsetY },
    shadowOpacity: metric.opacity,
    shadowRadius: metric.radius,
  };
}

// === COLOUR PALETTES ===
// Raw colours for each theme. Theme specs below read only from these palettes and
// PureColors, so no theme tone is a raw hex literal.
//
// Naming is the same in every palette:
// - `light` and `dark` hold the neutrals for that mode: background, surface, surfaceRaised
//   (secondary surface), border, text, textMuted (secondary text, icons), textFaint (tertiary).
// - Hues use one suffix scheme:
//     <hue>        saturated base colour
//     <hue>Ink     light-mode text and icon strength, >= 4.5:1 on the light neutrals
//     <hue>Tint    light-mode pale fill
//     <hue>Bright  dark-mode lifted text strength
//     <hue>Dim     dark-mode deep fill
// - highContrastText and lowContrastText are the inks used on high- and low-contrast surfaces.

/** Pure white and black, shared by every theme (pure, pureInverse, and scrims). */
export const PureColors = {
  white: '#FFFFFF',
  black: '#000000',
} as const;

// === DEEP SPACE PALETTE ===
// Deep Space & Mint. Light-mode inks are deep enough for >= 4.5:1 text on the light neutrals.
export const DeepSpacePalette = {
  light: {
    background: '#F5F5FA',
    surface: '#FFFFFF',
    surfaceRaised: '#EBEBF0',
    border: '#E1E1E6',
    text: '#1A1A1E',
    textMuted: '#5E5E64',
    textFaint: '#68686D',
  },
  dark: {
    background: '#0A0A0C',
    surface: '#14141A',
    surfaceRaised: '#1E1E26',
    border: '#2A2A35',
    text: '#F0ECE4', // Bone
    textMuted: '#8A8694', // Muted lavender grey
    textFaint: '#888888',
  },
  mint: '#7DD3A8',
  mintDim: '#2A4A3D',
  mintInk: '#16734C',
  mintTint: '#E3F5EC',
  red: '#EB5757',
  redDim: '#351616', // Dark error tint: keeps red text at >= 4.5:1
  redInk: '#B83232',
  redTint: '#FDECEC',
  blue: '#5D9CEC',
  blueDim: '#1F2C3D',
  blueInk: '#1D5FAD',
  blueTint: '#E8F2FF',
  orange: '#F2994A',
  orangeDim: '#3D2A1A',
  orangeInk: '#A34D00',
  orangeTint: '#FFF5E5',
  purple: '#BB6BD9',
  purpleInk: '#7E3AA8',
  highContrastText: '#FAFAFA',
  lowContrastText: '#111114',
  // Categorical series, eight per mode. Slots 1-4 sit well away from the semantic good/bad
  // hues, so the first categories never read as income, expense or error.
  categorical: {
    light: ['#027493', '#724AAB', '#A23E7C', '#2F60B2', '#BC4C31', '#628202', '#A17904', '#02736E'],
    dark: ['#58CEF8', '#C9ACFF', '#F59ECF', '#98BFFE', '#FFA28A', '#ACCB73', '#F1C45E', '#67D2CC'],
  },
} as const;

// === IVY PALETTE ===
export const IvyPalette = {
  light: {
    background: '#F4F4F8',
    surface: '#FFFFFF',
    surfaceRaised: '#EBEBF0',
    border: '#EBEBF0',
    text: '#09090A',
    textMuted: '#6A6A70',
    textFaint: '#69697A',
  },
  dark: {
    background: '#09090A',
    surface: '#1C1C1F',
    surfaceRaised: '#25252A',
    border: '#303033',
    text: '#FAFAFC',
    textMuted: '#CBCBD6',
    textFaint: '#8B8B91',
  },
  gray: '#74747A', // Light-mode icon tone
  purple: '#5C3DF5',
  purpleTint: '#E9E5FD',
  purpleBright: '#8E79F8',
  purpleDim: '#36248F',
  green: '#12B880',
  greenInk: '#0C7954',
  greenTint: '#ABF5DC',
  greenDim: '#0A3D2B',
  orange: '#F57A3D',
  orangeInk: '#BA440A',
  orangeTint: '#FFE8D6',
  orangeDim: '#4A2412',
  redInk: '#D60B0B',
  redTint: '#FBE3E3',
  redBright: '#F65151',
  redDim: '#8F2424',
  blue: '#3193F5',
  blueInk: '#0A6ACA',
  blueTint: '#D6EAF8',
  blueDim: '#24598F',
  yellow: '#F5D018',
  highContrastText: '#FAFAFC',
  lowContrastText: '#1C1C1F',
  categorical: {
    light: ['#00768A', '#7235D0', '#A61B86', '#0559D2', '#C54300', '#3E7B00', '#8A7304', '#037465'],
    dark: ['#11CDED', '#BDA7FE', '#FD88D9', '#8EB8FE', '#FE9975', '#8CD55E', '#F4CE23', '#0FD4BB'],
  },
} as const;

// === EDITORIAL PALETTE ===
// Slate and off-white: calm, professional, warm.
export const EditorialPalette = {
  light: {
    background: '#F8F9FA',
    surface: '#FFFFFF',
    surfaceRaised: '#ECF0F1',
    border: '#D5D8DC',
    text: '#2C3E50', // Deep slate
    textMuted: '#5D6D7E',
    textFaint: '#5F7072',
  },
  dark: {
    background: '#1C2833',
    surface: '#253545',
    surfaceRaised: '#2E4053',
    border: '#34495E',
    text: '#ECF0F1',
    textMuted: '#AAB7B8',
    textFaint: '#A1ABAB',
  },
  slateBlueInk: '#4A6EA4',
  slateBlueTint: '#D6E4F0',
  slateBlueBright: '#90ABCF',
  slateBlueDim: '#1F3044',
  green: '#2ECC71',
  greenInk: '#1C7C45',
  greenTint: '#D4EFDF',
  greenDim: '#1A3D2B',
  amberInk: '#A75813',
  amberTint: '#FDEBD0',
  amberBright: '#EA9549',
  amberDim: '#3D2A1A',
  red: '#C0392B',
  redTint: '#FADBD8',
  redBright: '#F08E84',
  redDim: '#3D1A1A',
  blueInk: '#2572A5',
  blueTint: '#D6EAF8',
  blueBright: '#64B1E3',
  blueDim: '#1A2D3D',
  purple: '#8E44AD',
  purpleBright: '#C39BD3',
  highContrastText: '#ECF0F1',
  lowContrastText: '#1C2833',
  categorical: {
    light: ['#2266A4', '#814A8D', '#057176', '#7E5E01', '#3D3C86', '#9A4729', '#626A03', '#9B424D'],
    dark: ['#73B6FA', '#D398E0', '#30C8CF', '#D4AB4F', '#8489DA', '#F29676', '#AFBA5C', '#F39098'],
  },
} as const;

// === GOLD OBSIDIAN PALETTE ===
// Obsidian neutrals with a gold primary. Warm bronze stands in for orange, garnet for red.
export const GoldObsidianPalette = {
  light: {
    background: '#FDFBF7', // Warm paper
    surface: '#FFFFFF',
    surfaceRaised: '#F5F2ED',
    border: '#E8E4DE',
    text: '#1C1917', // Obsidian
    textMuted: '#6B6864',
    textFaint: '#726E6A',
  },
  dark: {
    background: '#0A0C10', // Obsidian
    surface: '#16181D',
    surfaceRaised: '#24272E',
    border: '#30343D',
    text: '#F0EDE8', // Bone
    textMuted: '#8F8D88',
    textFaint: '#8D8D8D',
  },
  mutedIcon: '#8E8B86', // Dark-mode icon tone
  gold: '#D4AF37', // Polished satin gold
  goldInk: '#856C1D',
  goldTint: '#F7F2E8',
  goldDim: '#3D341F',
  red: '#991B1B', // Blood garnet
  redTint: '#FFE5E5',
  redBright: '#E46565',
  redDim: '#3D1A1A',
  emerald: '#10B981', // Vibrant emerald
  emeraldInk: '#0B7E58',
  orangeInk: '#B35309', // Warm bronze
  orangeTint: '#FFF5E5',
  orangeBright: '#E4690B',
  orangeDim: '#3D2A1A',
  blueInk: '#0D64F4', // Blue sapphire
  blueTint: '#FDF7E8', // Warm cream fill for the asset role
  blueBright: '#4A8BF7',
  blueDim: '#1E3A8A',
  purple: '#721C24', // Wine garnet
  purpleBright: '#A97ACD',
  highContrastText: '#F0EDE8',
  lowContrastText: '#1C1917',
  categorical: {
    light: ['#335AA6', '#6A499B', '#006C6C', '#8E3A6E', '#775801', '#97400D', '#4E6801', '#077FA8'],
    dark: ['#9BBEFF', '#C9ACFF', '#44D6D6', '#F59ECF', '#E1B75C', '#FEA47C', '#ACCB73', '#A6E1FE'],
  },
} as const;

// === THEME TYPES ===
/** Base colours every theme defines explicitly, in light and dark. */
export interface ThemeBase {
  primary: string;
  primaryLight: string;
  success: string;
  successLight: string;
  warning: string;
  warningLight: string;
  error: string;
  errorLight: string;
  asset: string;
  assetLight: string;
  liability: string;
  equity: string;
  income: string;
  expense: string;
  transfer: string;
  background: string;
  surface: string;
  surfaceSecondary: string;
  border: string;
  text: string;
  textSecondary: string;
  textTertiary: string;
  icon: string;
  overlay: string;
  divider: string;
  pure: string;
  pureInverse: string;
  onPrimary: string;
  onHighContrastSurface: string;
  onLowContrastSurface: string;
}

/**
 * Named roles for states, tints, lines, shadows and selection chrome. Each role is
 * derived from the base colours by `deriveThemeRoles`; a theme may override any role.
 * Solid hex where the colour sits on a known surface; rgba where translucency is the point.
 */
export interface ThemeRoles {
  // Accent states, solid on `surface`.
  /** Selected chip, row, badge or option fill. */
  selected: string;
  /** Faint wash behind an active panel or range. */
  selectedWash: string;
  /** Subtle accent fill for pills, unselected chips and hovered accent rows. */
  accentFill: string;
  /** Accent outline or icon tile at medium strength. */
  accentMedium: string;
  /** Strong accent outline on action pills and selected chips. */
  accentStrong: string;
  /** Outline for active panels, selected controls and the selection bar. */
  selectedBorder: string;
  /** Focused field edge. */
  focusRing: string;
  /** Glow behind the selection bar. Transparent in light mode. */
  accentGlow: string;

  // Neutral lines and fills, solid on `surface`.
  /** Whisper outline and quiet chip border. */
  borderSubtle: string;
  /** Hairline dividers and separators. */
  borderHairline: string;
  /** Firm control outline and divider. */
  borderStrong: string;
  /** Inset control or panel fill at medium strength. */
  surfaceMuted: string;
  /** Deeper inset fill for pills and notes. */
  surfaceInset: string;
  /** Hover or pressed fill on neutral controls. */
  neutralFill: string;

  // Ink drawn on each status tint (its `*Light` token), readable at >= 4.5:1.
  onPrimaryLight: string;
  onSuccessLight: string;
  onWarningLight: string;
  onErrorLight: string;
  onAssetLight: string;

  // Elevation and floating selection chrome.
  /** Base shadow colour. Light themes use a tinted near-black; dark themes use black. */
  shadow: string;
  /** Strong layer of the floating selection shadow. */
  selectionShadow: string;
  /** Soft layer of the floating selection shadow. */
  selectionShadowSoft: string;
  /** Selection-bar edge scrim, nearest the edge. */
  selectionEdgePeak: string;
  /** Selection-bar edge scrim, mid-fade. */
  selectionEdgeMid: string;
  /** Selection-bar card fill. */
  selectionBarSurface: string;
  /** Chip fill inside the selection bar (inverse of the bar fill). */
  selectionBarChip: string;
}

export type Theme = ThemeBase & ThemeRoles;

/** A theme as authored: base colours plus optional role overrides. */
export type ThemeDefinition = ThemeBase & Partial<ThemeRoles>;

/**
 * The independent colour choices for one mode of a theme. Every other base colour follows
 * from these by the shared mapping in `buildThemeBase`.
 */
export type ThemeTones = Pick<
  ThemeBase,
  | 'background'
  | 'surface'
  | 'surfaceSecondary'
  | 'border'
  | 'text'
  | 'textSecondary'
  | 'textTertiary'
  | 'primary'
  | 'success'
  | 'warning'
  | 'error'
  | 'asset'
  | 'transfer'
  | 'primaryLight'
  | 'successLight'
  | 'warningLight'
  | 'errorLight'
  | 'assetLight'
  | 'onPrimary'
  | 'onHighContrastSurface'
  | 'onLowContrastSurface'
  | 'overlay'
>;

/**
 * Eight categorical series colours for one mode, in series order. Deliberately a tuple, not a
 * list of semantic keys: categories get their own hues, not income, expense or status colours.
 */
export type CategoricalColors = readonly [
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
];

/** A theme as authored: tones per mode, the font it arrives with, and rare exceptions. */
export interface ThemeSpec {
  /** Display order in theme pickers. */
  order: number;
  /** Typography a theme arrives with when the user picks it. The font setting can still change it. */
  fontId: FontId;
  light: ThemeTones;
  dark: ThemeTones;
  /** Categorical series palette per mode. Kept apart from `Theme`, whose values are single colours. */
  categorical: { light: CategoricalColors; dark: CategoricalColors };
  /** Per-mode departures from the shared mapping. Each one needs a reason next to it. */
  overrides?: { light?: Partial<ThemeDefinition>; dark?: Partial<ThemeDefinition> };
  /** Optional shape, spacing density, and elevation tuning overrides (defaults to global tokens). */
  tokens?: ThemeTokenOverrides;
}

/**
 * Maps a theme's tones to the full base colours with the shared semantics: income and
 * equity read as success, liability as warning, expense as error, and dividers as border.
 * Pure white and black flip with the mode.
 */
export function buildThemeBase(tones: ThemeTones, mode: ThemeMode): ThemeBase {
  const dark = mode === 'dark';
  return {
    primary: tones.primary,
    primaryLight: tones.primaryLight,
    success: tones.success,
    successLight: tones.successLight,
    warning: tones.warning,
    warningLight: tones.warningLight,
    error: tones.error,
    errorLight: tones.errorLight,
    asset: tones.asset,
    assetLight: tones.assetLight,
    liability: tones.warning,
    equity: tones.success,
    income: tones.success,
    expense: tones.error,
    transfer: tones.transfer,
    background: tones.background,
    surface: tones.surface,
    surfaceSecondary: tones.surfaceSecondary,
    border: tones.border,
    text: tones.text,
    textSecondary: tones.textSecondary,
    textTertiary: tones.textTertiary,
    icon: tones.textSecondary,
    overlay: tones.overlay,
    divider: tones.border,
    pure: dark ? PureColors.black : PureColors.white,
    pureInverse: dark ? PureColors.white : PureColors.black,
    onPrimary: tones.onPrimary,
    onHighContrastSurface: tones.onHighContrastSurface,
    onLowContrastSurface: tones.onLowContrastSurface,
  };
}

const ON_TINT_MIN_RATIO = 4.5;

/**
 * Derives every role from a theme's base colours. Explicit values on a definition win
 * (see `resolveThemeSpec`). Mode only decides which way shadows, scrims and the
 * selection bar lean: dark mode uses deeper shadows and an inverted selection bar.
 */
export function deriveThemeRoles(base: ThemeBase, mode: ThemeMode): ThemeRoles {
  const dark = mode === 'dark';
  const onSurface = (color: string, alpha: number) => blendColors(color, base.surface, alpha);
  const shadow = dark ? '#000000' : blendColors(base.text, '#000000', 0.9);
  const scrimColor = dark ? base.background : base.text;

  return {
    selected: onSurface(base.primary, Opacity.soft),
    selectedWash: onSurface(base.primary, Opacity.selection),
    accentFill: onSurface(base.primary, Opacity.hover),
    accentMedium: onSurface(base.primary, Opacity.medium),
    accentStrong: onSurface(base.primary, Opacity.heavy),
    selectedBorder: onSurface(base.primary, Opacity.active),
    focusRing: base.primary,
    accentGlow: withOpacity(base.primary, dark ? Opacity.shadow : Opacity.none),

    borderSubtle: blendColors(base.border, base.surface, Opacity.active),
    borderHairline: blendColors(base.border, base.surface, Opacity.medium),
    borderStrong: blendColors(base.text, base.border, Opacity.soft),
    surfaceMuted: blendColors(base.surfaceSecondary, base.surface, Opacity.medium),
    surfaceInset: blendColors(base.surfaceSecondary, base.surface, Opacity.heavy),
    neutralFill: onSurface(base.text, Opacity.hover),

    onPrimaryLight: getReadableColor(base.primary, base.primaryLight, ON_TINT_MIN_RATIO),
    onSuccessLight: getReadableColor(base.success, base.successLight, ON_TINT_MIN_RATIO),
    onWarningLight: getReadableColor(base.warning, base.warningLight, ON_TINT_MIN_RATIO),
    onErrorLight: getReadableColor(base.error, base.errorLight, ON_TINT_MIN_RATIO),
    onAssetLight: getReadableColor(base.asset, base.assetLight, ON_TINT_MIN_RATIO),

    shadow,
    selectionShadow: withOpacity(shadow, dark ? Opacity.heavy : Opacity.active),
    selectionShadowSoft: withOpacity(shadow, dark ? Opacity.medium : Opacity.hover),
    selectionEdgePeak: withOpacity(scrimColor, dark ? Opacity.medium : Opacity.active),
    selectionEdgeMid: withOpacity(scrimColor, dark ? Opacity.active : Opacity.selection),
    selectionBarSurface: dark ? base.surfaceSecondary : base.surface,
    selectionBarChip: dark ? base.surface : base.surfaceSecondary,
  };
}

// === SEMANTIC THEME SPECS ===
// Each theme lists its tones per mode. Everything else follows from the shared mapping in
// `buildThemeBase`. Overrides are reserved for the few places a theme departs from it.

/** Neutral tones for one mode of a palette. The same seven roles in every theme. */
const neutralTones = (palette: {
  background: string;
  surface: string;
  surfaceRaised: string;
  border: string;
  text: string;
  textMuted: string;
  textFaint: string;
}) => ({
  background: palette.background,
  surface: palette.surface,
  surfaceSecondary: palette.surfaceRaised,
  border: palette.border,
  text: palette.text,
  textSecondary: palette.textMuted,
  textTertiary: palette.textFaint,
});

const DeepSpaceSpec: ThemeSpec = {
  order: 1,
  fontId: FontIds.DEEP_SPACE,
  categorical: DeepSpacePalette.categorical,
  // Light mode uses deep inks of the Deep Space hues. Raw mint (#7DD3A8) is
  // 1.79:1 on white, so it is reserved for dark mode where it reads at 10:1.
  light: {
    ...neutralTones(DeepSpacePalette.light),
    primary: DeepSpacePalette.mintInk,
    success: DeepSpacePalette.mintInk,
    warning: DeepSpacePalette.orangeInk,
    error: DeepSpacePalette.redInk,
    asset: DeepSpacePalette.blueInk,
    transfer: DeepSpacePalette.purpleInk,
    primaryLight: DeepSpacePalette.mintTint,
    successLight: DeepSpacePalette.mintTint,
    warningLight: DeepSpacePalette.orangeTint,
    errorLight: DeepSpacePalette.redTint,
    assetLight: DeepSpacePalette.blueTint,
    onPrimary: PureColors.white,
    onHighContrastSurface: DeepSpacePalette.highContrastText,
    onLowContrastSurface: DeepSpacePalette.lowContrastText,
    overlay: withOpacity(DeepSpacePalette.dark.background, Opacity.medium),
  },
  dark: {
    ...neutralTones(DeepSpacePalette.dark),
    primary: DeepSpacePalette.mint,
    success: DeepSpacePalette.mint,
    warning: DeepSpacePalette.orange,
    error: DeepSpacePalette.red,
    asset: DeepSpacePalette.blue,
    transfer: DeepSpacePalette.purple,
    primaryLight: DeepSpacePalette.mintDim,
    successLight: DeepSpacePalette.mintDim,
    warningLight: DeepSpacePalette.orangeDim,
    errorLight: DeepSpacePalette.redDim,
    assetLight: DeepSpacePalette.blueDim,
    onPrimary: DeepSpacePalette.dark.background,
    onHighContrastSurface: DeepSpacePalette.highContrastText,
    onLowContrastSurface: DeepSpacePalette.lowContrastText,
    overlay: withOpacity(PureColors.black, Opacity.heavy),
  },
};

const IvySpec: ThemeSpec = {
  order: 3,
  fontId: FontIds.IVY,
  categorical: IvyPalette.categorical,
  light: {
    ...neutralTones(IvyPalette.light),
    primary: IvyPalette.purple,
    success: IvyPalette.greenInk,
    warning: IvyPalette.orangeInk,
    error: IvyPalette.redInk,
    asset: IvyPalette.blueInk,
    transfer: IvyPalette.purple,
    primaryLight: IvyPalette.purpleTint, // Pale violet fill; the saturated purple is too strong for a tint
    successLight: IvyPalette.greenTint,
    warningLight: IvyPalette.orangeTint,
    errorLight: IvyPalette.redTint, // Pale red fill; the saturated red is too strong for a tint
    assetLight: IvyPalette.blueTint,
    onPrimary: PureColors.white,
    onHighContrastSurface: IvyPalette.highContrastText,
    onLowContrastSurface: IvyPalette.lowContrastText,
    overlay: withOpacity(IvyPalette.dark.background, Opacity.medium),
  },
  dark: {
    ...neutralTones(IvyPalette.dark),
    primary: IvyPalette.purpleBright,
    success: IvyPalette.green,
    warning: IvyPalette.orange,
    error: IvyPalette.redBright,
    asset: IvyPalette.blue,
    transfer: IvyPalette.purpleBright,
    primaryLight: IvyPalette.purpleDim,
    successLight: IvyPalette.greenDim, // Deep green fill for dark mode
    warningLight: IvyPalette.orangeDim, // Deep amber fill for dark mode
    errorLight: IvyPalette.redDim,
    assetLight: IvyPalette.blueDim,
    onPrimary: IvyPalette.dark.background,
    onHighContrastSurface: IvyPalette.highContrastText,
    onLowContrastSurface: IvyPalette.lowContrastText,
    overlay: withOpacity(PureColors.black, Opacity.strong),
  },
  overrides: {
    // Light icons are the mid grey, not the secondary text ink.
    light: { icon: IvyPalette.gray },
  },
};

const EditorialSpec: ThemeSpec = {
  order: 4,
  fontId: FontIds.EDITORIAL,
  categorical: EditorialPalette.categorical,
  light: {
    ...neutralTones(EditorialPalette.light),
    primary: EditorialPalette.slateBlueInk,
    success: EditorialPalette.greenInk,
    warning: EditorialPalette.amberInk,
    error: EditorialPalette.red,
    asset: EditorialPalette.blueInk,
    transfer: EditorialPalette.purple,
    primaryLight: EditorialPalette.slateBlueTint,
    successLight: EditorialPalette.greenTint,
    warningLight: EditorialPalette.amberTint,
    errorLight: EditorialPalette.redTint, // Pale red fill; the saturated red is too strong for a tint
    assetLight: EditorialPalette.blueTint,
    onPrimary: PureColors.white,
    onHighContrastSurface: EditorialPalette.highContrastText,
    onLowContrastSurface: EditorialPalette.lowContrastText,
    overlay: withOpacity(EditorialPalette.light.text, Opacity.medium),
  },
  dark: {
    ...neutralTones(EditorialPalette.dark),
    primary: EditorialPalette.slateBlueBright, // Lighter slate blue for dark bg
    success: EditorialPalette.green,
    warning: EditorialPalette.amberBright,
    error: EditorialPalette.redBright,
    asset: EditorialPalette.blueBright,
    transfer: EditorialPalette.purpleBright,
    primaryLight: EditorialPalette.slateBlueDim,
    successLight: EditorialPalette.greenDim,
    warningLight: EditorialPalette.amberDim,
    errorLight: EditorialPalette.redDim,
    assetLight: EditorialPalette.blueDim,
    onPrimary: EditorialPalette.dark.background,
    onHighContrastSurface: EditorialPalette.highContrastText,
    onLowContrastSurface: EditorialPalette.lowContrastText,
    overlay: withOpacity(PureColors.black, Opacity.heavy),
  },
};

const GoldObsidianSpec: ThemeSpec = {
  order: 2,
  fontId: FontIds.DEEP_SPACE, // Serif display heading suits the obsidian palette; no font of its own
  categorical: GoldObsidianPalette.categorical,
  light: {
    ...neutralTones(GoldObsidianPalette.light),
    primary: GoldObsidianPalette.goldInk,
    success: GoldObsidianPalette.goldInk,
    warning: GoldObsidianPalette.orangeInk,
    error: GoldObsidianPalette.red,
    asset: GoldObsidianPalette.blueInk,
    transfer: GoldObsidianPalette.purple,
    primaryLight: GoldObsidianPalette.goldTint,
    successLight: GoldObsidianPalette.goldTint,
    warningLight: GoldObsidianPalette.orangeTint,
    errorLight: GoldObsidianPalette.redTint,
    assetLight: GoldObsidianPalette.blueTint,
    onPrimary: PureColors.white,
    onHighContrastSurface: GoldObsidianPalette.highContrastText,
    onLowContrastSurface: GoldObsidianPalette.lowContrastText,
    overlay: withOpacity(GoldObsidianPalette.dark.background, Opacity.medium),
  },
  dark: {
    ...neutralTones(GoldObsidianPalette.dark),
    primary: GoldObsidianPalette.gold,
    success: GoldObsidianPalette.gold,
    warning: GoldObsidianPalette.orangeBright,
    error: GoldObsidianPalette.redBright,
    asset: GoldObsidianPalette.blueBright,
    transfer: GoldObsidianPalette.purpleBright,
    primaryLight: GoldObsidianPalette.goldDim,
    successLight: GoldObsidianPalette.goldDim,
    warningLight: GoldObsidianPalette.orangeDim,
    errorLight: GoldObsidianPalette.redDim,
    assetLight: GoldObsidianPalette.blueDim,
    onPrimary: GoldObsidianPalette.dark.background,
    onHighContrastSurface: GoldObsidianPalette.highContrastText,
    onLowContrastSurface: GoldObsidianPalette.lowContrastText,
    overlay: withOpacity(PureColors.black, Opacity.strong),
  },
  overrides: {
    // Light income reads as emerald, not the gold success ink.
    light: { income: GoldObsidianPalette.emeraldInk },
    // Dark income is emerald too, and icons use the muted icon tone.
    dark: { income: GoldObsidianPalette.emerald, icon: GoldObsidianPalette.mutedIcon },
  },
};

// === THEME REGISTRY ===
export const ThemeSpecs: Record<ThemeId, ThemeSpec> = {
  [ThemeIds.DEEP_SPACE]: DeepSpaceSpec,
  [ThemeIds.IVY]: IvySpec,
  [ThemeIds.EDITORIAL]: EditorialSpec,
  [ThemeIds.GOLD_OBSIDIAN]: GoldObsidianSpec,
};

/** Base colours plus the derived roles. Overrides in the spec win over both. */
const resolveThemeSpec = (spec: ThemeSpec, mode: ThemeMode): Theme => {
  const definition: ThemeDefinition = {
    ...buildThemeBase(spec[mode], mode),
    ...spec.overrides?.[mode],
  };
  return { ...deriveThemeRoles(definition, mode), ...definition };
};

/** Resolves optional non-color token overrides on a ThemeSpec, falling back to globals. */
export function resolveThemeDesign(spec: Pick<ThemeSpec, 'tokens'>): ResolvedThemeDesign {
  const overrides = spec.tokens;
  const radius: RadiusScale = overrides?.radius
    ? { ...Shape.radius, ...overrides.radius }
    : Shape.radius;

  const spacingDensity =
    overrides?.spacingDensity !== undefined &&
    Number.isFinite(overrides.spacingDensity) &&
    overrides.spacingDensity > 0
      ? overrides.spacingDensity
      : 1;

  let spacing: SpacingScale = Spacing;
  if (spacingDensity !== 1 || overrides?.spacing) {
    const scaledEntries = (Object.keys(Spacing) as SpacingKey[]).map(key => {
      const base = Spacing[key];
      const scaled =
        key === 'none' || key === 'full' || spacingDensity === 1
          ? base
          : Math.round(base * spacingDensity);
      return [key, scaled] as const;
    });
    spacing = {
      ...(Object.fromEntries(scaledEntries) as SpacingScale),
      ...overrides?.spacing,
    };
  }

  let elevation: Record<ElevationKey, ElevationMetric> = DEFAULT_ELEVATION_SPECS;
  if (overrides?.elevation) {
    const entries = (Object.keys(DEFAULT_ELEVATION_SPECS) as ElevationKey[]).map(key => [
      key,
      { ...DEFAULT_ELEVATION_SPECS[key], ...overrides.elevation?.[key] },
    ]);
    elevation = Object.fromEntries(entries) as Record<ElevationKey, ElevationMetric>;
  }

  return {
    radius,
    spacing,
    spacingDensity,
    elevation,
  };
}

// Resolved once, so each theme object keeps a stable identity for memo and callback deps.
export const ThemeSchemes: Record<ThemeId, { light: Theme; dark: Theme }> = Object.fromEntries(
  (Object.keys(ThemeSpecs) as ThemeId[]).map(themeId => [
    themeId,
    {
      light: resolveThemeSpec(ThemeSpecs[themeId], 'light'),
      dark: resolveThemeSpec(ThemeSpecs[themeId], 'dark'),
    },
  ]),
) as Record<ThemeId, { light: Theme; dark: Theme }>;

export const ThemeDesignSchemes: Record<ThemeId, ResolvedThemeDesign> = Object.fromEntries(
  (Object.keys(ThemeSpecs) as ThemeId[]).map(themeId => [
    themeId,
    resolveThemeDesign(ThemeSpecs[themeId]),
  ]),
) as Record<ThemeId, ResolvedThemeDesign>;

export interface ThemeCatalogEntry {
  id: ThemeId;
  fontId: FontId;
  order: number;
}

const THEME_CATALOG: readonly ThemeCatalogEntry[] = (Object.keys(ThemeSpecs) as ThemeId[])
  .map(id => ({
    id,
    fontId: ThemeSpecs[id].fontId,
    order: ThemeSpecs[id].order,
  }))
  .sort((a, b) => a.order - b.order);

const VALID_THEME_ID_SET: ReadonlySet<string> = new Set(THEME_CATALOG.map(entry => entry.id));

/** Ordered theme catalog derived from `ThemeSpecs`. */
export const getThemeCatalog = (): readonly ThemeCatalogEntry[] => THEME_CATALOG;

/** Validates whether an unknown value is a registered `ThemeId`. */
export const isThemeId = (value: unknown): value is ThemeId =>
  typeof value === 'string' && VALID_THEME_ID_SET.has(value);

/** Parses an unknown value into a registered `ThemeId`, or returns `undefined`. */
export const parseThemeId = (value: unknown): ThemeId | undefined =>
  isThemeId(value) ? value : undefined;

/** The typography a theme arrives with. The font setting can still change it afterwards. */
export const getThemeDefaultFontId = (themeId: ThemeId): FontId =>
  (ThemeSpecs[themeId] || ThemeSpecs[ThemeIds.DEEP_SPACE]).fontId;

// Helper to resolve theme colors
export const getThemeColors = (themeId: ThemeId, mode: ThemeMode): Theme => {
  const scheme = ThemeSchemes[themeId] || ThemeSchemes[ThemeIds.DEEP_SPACE];
  return scheme[mode];
};

/** Resolved shape, spacing density, and elevation tuning for a theme. */
export const getThemeDesign = (themeId: ThemeId): ResolvedThemeDesign =>
  ThemeDesignSchemes[themeId] || ThemeDesignSchemes[ThemeIds.DEEP_SPACE];

/** Categorical series colours for a theme and mode. Palette constants, so identity is stable. */
export const getCategoricalColors = (themeId: ThemeId, mode: ThemeMode): CategoricalColors => {
  const spec = ThemeSpecs[themeId] || ThemeSpecs[ThemeIds.DEEP_SPACE];
  return spec.categorical[mode];
};

// === CONTEXTUAL TOKENS ===
// Specific UI roles mapped to semantic colors
// These will be used by core components to reduce ad-hoc styling
export type ContextualTokens = {
  input: {
    background: string;
    border: string;
    text: string;
    placeholder: string;
  };
  card: {
    background: string;
    border: string;
  };
  hero: {
    text: string;
    placeholder: string;
  };
};

export const getContextualTokens = (theme: Theme): ContextualTokens => ({
  input: {
    background: theme.surface,
    border: theme.border,
    text: theme.text,
    placeholder: theme.textTertiary,
  },
  card: {
    background: theme.surface,
    border: theme.border,
  },
  hero: {
    text: theme.text,
    placeholder: withOpacity(theme.text, Opacity.muted),
  },
});

// === LAYOUT CONSTANTS ===
// Interaction areas and component-specific dimensions
export const Layout = {
  form: {
    maxWidth: 640,
  },
  /** Scroll content bottom padding so the last row clears what floats over it. */
  listBottomInset: {
    /** Tab pages: the bottom tab bar and its centre add button. */
    tab: Size.buttonLg + Spacing.xl,
    /** Screens with a floating action button above the content. */
    fab: Size.fab + Spacing.xxxxl + Size.buttonMd,
  },
  touchTarget: {
    minHeight: 110,
  },
  modal: {
    /** Scrollable list body inside confirmation / cascade sheets. */
    listMaxHeight: 360,
  },
  chart: {
    donut: {
      defaultStrokeWidth: 20,
      defaultSize: 200,
    },
  },
  datePicker: {
    monthSlider: {
      initialIndex: 25,
      itemWidth: 120,
    },
  },
} as const;

// === ANIMATION CONSTANTS ===
// Timing values for interactions
export const Animation = {
  dataRefreshDebounce: 150,
  observeDebounce: 200,
} as const;

// === Z-INDEX STACK ===
// Standardized layering for the application
export const ZIndex = {
  fab: 100,
  toast: 2000,
} as const;

// === TYPE DEFINITIONS ===

export type ThemeMode = 'light' | 'dark';
export type ColorKey = keyof Theme;
export type OpacityKey = keyof typeof Opacity;
export type SpacingKey = keyof typeof Spacing;
export type TypographySize = keyof typeof Typography.sizes;
export type RadiusKey = keyof typeof Shape.radius;
