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
  boxShadow?: string;
  shadowColor?: string;
  shadowOffset?: { width: number; height: number };
  shadowOpacity?: number;
  shadowRadius?: number;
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

/** Resolves a lift level to a full style using the theme's shadow roles. */
export function getElevationStyle(theme: Theme, level: ElevationKey): ElevationStyle {
  const elevation = ElevationLevels[level];
  switch (level) {
    case 'none':
      return {
        elevation,
        shadowColor: 'transparent',
        shadowOffset: { width: 0, height: 0 },
        shadowOpacity: 0,
        shadowRadius: 0,
      };
    case 'sm':
      return {
        elevation,
        shadowColor: theme.shadow,
        boxShadow: `0px 1px 2px ${withOpacity(theme.shadow, Opacity.selection)}`,
      };
    case 'md':
      return {
        elevation,
        shadowColor: theme.shadow,
        boxShadow: `0px 2px 4px ${withOpacity(theme.shadow, Opacity.shadow)}`,
      };
    case 'lg':
      return {
        elevation,
        shadowColor: theme.shadow,
        boxShadow: `0px 4px 8px ${withOpacity(theme.shadow, Opacity.hover)}`,
      };
    case 'selection':
      return {
        elevation,
        shadowColor: theme.shadow,
        boxShadow: `0px 10px 28px 2px ${theme.selectionShadow}, 0px 3px 10px 0px ${theme.selectionShadowSoft}`,
      };
  }
}

// === LANDING PAGE PALETTE (Deep Space) ===
// Deep Space & Mint Theme
export const DeepSpacePalette = {
  // Neutrals (Rich Space Grays)
  background: '#0A0A0C', // Main background (Deep Space)
  surface: '#14141A', // Cards/Containers (Deep Space Gray)
  surfaceHighlight: '#1E1E26', // Hover/Active states (Old Surface)

  // Text
  textPrimary: '#F0ECE4', // Bone/Off-White (High Contrast)
  textSecondary: '#8A8694', // Muted Lavender/Gray

  // Brand / Accents
  mint: '#7DD3A8', // Primary Accent (Success/Income/Brand)
  mintDim: '#2A4A3D', // Muted Mint (Backgrounds)

  // Semantic
  red: '#EB5757', // Error/Expense
  redDim: '#4A2A2A', // Muted Red
  blue: '#5D9CEC', // Asset
  blueDim: '#1F2C3D', // Muted Blue (Backgrounds)
  orange: '#F2994A', // Liability/Warning
  purple: '#BB6BD9', // Transfer
  redDimDeep: '#351616', // Dark error tint: keeps red text at >= 4.5:1

  // Light-mode inks: the same hues, deep enough for >= 4.5:1 text on
  // background, surface and surfaceSecondary (see deepSpaceContrast.test.ts).
  mintInk: '#16734C',
  mintTint: '#E3F5EC',
  redInk: '#B83232',
  redTint: '#FDECEC',
  orangeInk: '#A34D00',
  blueInk: '#1D5FAD',
  purpleInk: '#7E3AA8',

  // Standard
  white: '#FFFFFF',
  black: '#000000',
  transparent: 'transparent',
} as const;

// === IVY PALETTE (Original) ===
export const IvyPalette = {
  white: '#FAFAFC',
  extraLightGray: '#EBEBF0',
  lightGray: '#CBCBD6',
  gray: '#74747A',
  darkGray: '#303033',
  extraDarkGray: '#1C1C1F',
  black: '#09090A',
  trueBlack: '#000000',
  pureWhite: '#FFFFFF',

  purple: '#5C3DF5',
  purpleLight: '#9987F5',
  purpleDark: '#36248F',
  purpleExtraLight: '#B8ABF5',

  green: '#12B880',
  greenLight: '#5AE0B4',
  greenDark: '#0C7A56',
  greenExtraLight: '#ABF5DC',

  red: '#F53D3D',
  redLight: '#F5AB87',
  redDark: '#8F2424',
  redExtraLight: '#F5ABAB',

  orange: '#F57A3D',
  orangeLight: '#F5AB87',
  orangeDark: '#8F4724',

  blue: '#3193F5',
  blueLight: '#87BEF5',
  blueDark: '#24598F',
  blueExtraLight: '#D6EAF8', // Added for badge backgrounds

  yellow: '#F5D018',

  // Light-mode inks and dark-mode brights: same hues, shifted just past 4.5:1
  // on background, surface and surfaceSecondary (see themeContrast.test.ts).
  grayInk: '#6A6A70',
  grayMutedInk: '#69697A',
  greenInk: '#0C7954',
  orangeInk: '#BA440A',
  redInk: '#D60B0B',
  blueInk: '#0A6ACA',
  grayBright: '#8B8B91',
  purpleBright: '#8E79F8',
  redBright: '#F65151',
} as const;

/** Categorical phrase identities. Red is reserved for phrases beyond the allowed six. */
export const MatcherPhraseColors = [
  DeepSpacePalette.mint,
  DeepSpacePalette.blue,
  DeepSpacePalette.purple,
  DeepSpacePalette.orange,
  IvyPalette.yellow,
  '#22D3EE', // Cyan keeps the sixth phrase distinct from mint and blue.
] as const;

// Backwards compatibility for now (though we should migrate away from direct Palette usage)
// We alias Palette to DeepSpacePalette as it is the current default
export const Palette = DeepSpacePalette;

// === EDITORIAL PALETTE (Brand Guidelines) ===
// Slate & Off-White Theme — calm, professional, warm
export const EditorialPalette = {
  // Neutrals
  background: '#F8F9FA', // Off-White (guidelines)
  surface: '#FFFFFF', // Pure white cards
  surfaceHighlight: '#ECF0F1', // Light Gray (guidelines)

  // Text
  textPrimary: '#2C3E50', // Deep Slate (guidelines)
  textSecondary: '#95A5A6', // Medium Gray (guidelines)

  // Brand / Accents
  slateBlue: '#4A6FA5', // Primary Accent (guidelines)
  slateBlueDim: '#D6E4F0', // Muted Slate Blue

  // Semantic
  green: '#27AE60', // Confirmation/Safe (guidelines)
  greenDim: '#D4EFDF', // Muted green
  amber: '#E67E22', // Alert/Needs Attention (guidelines)
  amberDim: '#FDEBD0', // Muted amber
  red: '#C0392B', // Error/Critical (guidelines)
  redDim: '#F5B7B1', // Muted red
  blue: '#2980B9', // Asset
  blueDim: '#D6EAF8', // Muted blue
  purple: '#8E44AD', // Transfer

  // Light-mode inks and dark-mode brights (see themeContrast.test.ts).
  slateBlueInk: '#4A6EA4',
  mutedInk: '#5F7072',
  greenInk: '#1C7C45',
  amberInk: '#A75813',
  blueInk: '#2572A5',
  slateBlueBright: '#90ABCF',
  mutedBright: '#A1ABAB',
  amberBright: '#EA9549',
  redBright: '#F08E84',
  purpleBright: '#C39BD3',
  blueBright: '#64B1E3',
  slateDeep: '#1C2833', // Deep slate text on the bright slate primary

  // Standard
  white: '#FFFFFF',
  black: '#000000',
  transparent: 'transparent',
} as const;

// === GOLD OBSIDIAN PALETTE ===
export const GoldObsidianPalette = {
  // Neutrals (Obsidian)
  background: '#0A0C10',
  surface: '#16181D',
  surfaceHighlight: '#24272E',

  // Text (Bone/Paper)
  textPrimary: '#F0EDE8',
  textSecondary: '#8E8B86',
  textSecondaryBright: '#8F8D88', // Dark-mode secondary text, lifted to clear surfaceSecondary
  textTertiary: '#7A7A7A',

  // Brand (Gold)
  gold: '#D4AF37', // Polished Satin Gold (was #C5A050)
  goldDim: '#3D341F',

  // Semantic (Warm Precious Metals & Gems)
  red: '#991B1B', // Blood Garnet (was #B91C1C)
  redDim: '#450A0A',
  green: '#10B981', // Vibrant Emerald (was #059669)
  greenDim: '#064E3B',
  blue: '#3B82F6', // Blue Sapphire (was #A16207)
  blueDim: '#1E3A8A',
  orange: '#B45309', // Warm Bronze (was #94A3B8)
  purple: '#721C24', // Wine Garnet

  // Light-mode inks and dark-mode brights (see themeContrast.test.ts).
  goldInk: '#856C1D', // Deep antique gold for text and fills in light mode
  mutedInk: '#726E6A',
  blueInk: '#0D64F4',
  emeraldInk: '#0B7E58',
  orangeInk: '#B35309',
  mutedBright: '#8D8D8D',
  bronzeBright: '#E4690B',
  redBright: '#E46565',
  purpleBright: '#A97ACD',
  blueBright: '#4A8BF7',

  // Standard
  white: '#FFFFFF',
  black: '#000000',
  transparent: 'transparent',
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

const ON_TINT_MIN_RATIO = 4.5;

/**
 * Derives every role from a theme's base colours. Explicit values on a definition win
 * (see `resolveThemeDefinition`). Mode only decides which way shadows, scrims and the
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
    borderStrong: blendColors(base.border, base.surface, Opacity.heavy),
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

const resolveThemeDefinition = (definition: ThemeDefinition, mode: ThemeMode): Theme => ({
  ...deriveThemeRoles(definition, mode),
  ...definition,
});

// === SEMANTIC THEME DEFINITIONS ===

const DeepSpaceTheme: { light: ThemeDefinition; dark: ThemeDefinition } = {
  // Light mode uses deep inks of the Deep Space hues. Raw mint (#7DD3A8) is
  // 1.79:1 on white, so it is reserved for dark mode where it reads at 10:1.
  light: {
    primary: DeepSpacePalette.mintInk,
    primaryLight: DeepSpacePalette.mintTint,
    success: DeepSpacePalette.mintInk,
    successLight: DeepSpacePalette.mintTint,
    warning: DeepSpacePalette.orangeInk,
    warningLight: '#FFF5E5',
    error: DeepSpacePalette.redInk,
    errorLight: DeepSpacePalette.redTint,
    asset: DeepSpacePalette.blueInk,
    assetLight: '#E8F2FF', // Light blue for light mode
    liability: DeepSpacePalette.orangeInk,
    equity: DeepSpacePalette.mintInk,
    income: DeepSpacePalette.mintInk,
    expense: DeepSpacePalette.redInk,
    transfer: DeepSpacePalette.purpleInk,
    background: '#F5F5FA',
    surface: '#FFFFFF',
    surfaceSecondary: '#EBEBF0',
    border: '#E1E1E6',
    text: '#1A1A1E',
    textSecondary: '#5E5E64',
    textTertiary: '#68686D',
    icon: '#5E5E64',
    overlay: withOpacity('#0A0A0C', Opacity.medium),
    divider: '#E1E1E6',
    pure: '#FFFFFF',
    pureInverse: '#000000',
    onPrimary: '#FFFFFF',
    onHighContrastSurface: '#FAFAFA',
    onLowContrastSurface: '#111114',
  },
  dark: {
    primary: DeepSpacePalette.mint,
    primaryLight: DeepSpacePalette.mintDim,
    success: DeepSpacePalette.mint,
    successLight: DeepSpacePalette.mintDim,
    warning: DeepSpacePalette.orange,
    warningLight: '#3D2A1A',
    error: DeepSpacePalette.red,
    errorLight: DeepSpacePalette.redDimDeep,
    asset: DeepSpacePalette.blue,
    assetLight: DeepSpacePalette.blueDim, // Dark blue for dark mode
    liability: DeepSpacePalette.orange,
    equity: DeepSpacePalette.mint,
    income: DeepSpacePalette.mint,
    expense: DeepSpacePalette.red,
    transfer: DeepSpacePalette.purple,
    background: DeepSpacePalette.background,
    surface: DeepSpacePalette.surface,
    surfaceSecondary: DeepSpacePalette.surfaceHighlight,
    border: DeepSpacePalette.surfaceHighlight,
    text: DeepSpacePalette.textPrimary,
    textSecondary: DeepSpacePalette.textSecondary,
    textTertiary: '#888888',
    icon: DeepSpacePalette.textSecondary,
    overlay: withOpacity('#000000', Opacity.heavy),
    divider: DeepSpacePalette.surfaceHighlight,
    pure: '#000000',
    pureInverse: '#FFFFFF',
    onPrimary: '#0A0A0C',
    onHighContrastSurface: '#FAFAFA',
    onLowContrastSurface: '#111114',
  },
};

const IvyTheme: { light: ThemeDefinition; dark: ThemeDefinition } = {
  light: {
    primary: IvyPalette.purple,
    primaryLight: '#E9E5FD', // Pale violet fill; purpleExtraLight is too strong for a tint
    success: IvyPalette.greenInk,
    successLight: IvyPalette.greenExtraLight,
    warning: IvyPalette.orangeInk,
    warningLight: '#FFE8D6',
    error: IvyPalette.redInk,
    errorLight: '#FBE3E3', // Pale red fill; redExtraLight is too strong for a tint
    asset: IvyPalette.blueInk,
    assetLight: IvyPalette.blueExtraLight,
    liability: IvyPalette.orangeInk,
    equity: IvyPalette.greenInk,
    income: IvyPalette.greenInk,
    expense: IvyPalette.redInk,
    transfer: IvyPalette.purple,
    background: IvyPalette.white,
    surface: IvyPalette.white,
    surfaceSecondary: IvyPalette.extraLightGray,
    border: IvyPalette.extraLightGray,
    text: IvyPalette.black,
    textSecondary: IvyPalette.grayInk,
    textTertiary: IvyPalette.grayMutedInk,
    icon: IvyPalette.gray,
    overlay: withOpacity('#09090A', Opacity.medium),
    divider: IvyPalette.extraLightGray,
    pure: '#FFFFFF',
    pureInverse: '#000000',
    onPrimary: '#FFFFFF',
    onHighContrastSurface: '#FAFAFC',
    onLowContrastSurface: '#1C1C1F',
  },
  dark: {
    primary: IvyPalette.purpleBright,
    primaryLight: IvyPalette.purpleDark,
    success: IvyPalette.green,
    successLight: '#0A3D2B', // Deep green fill for dark mode
    warning: IvyPalette.orange,
    warningLight: '#4A2412', // Deep amber fill for dark mode
    error: IvyPalette.redBright,
    errorLight: IvyPalette.redDark,
    asset: IvyPalette.blue,
    assetLight: IvyPalette.blueDark, // Or maybe a more muted dark blue? blueDark is good.
    liability: IvyPalette.orange,
    equity: IvyPalette.green,
    income: IvyPalette.green,
    expense: IvyPalette.redBright,
    transfer: IvyPalette.purpleBright,
    background: IvyPalette.black,
    surface: IvyPalette.extraDarkGray,
    surfaceSecondary: '#25252A',
    border: IvyPalette.darkGray,
    text: IvyPalette.white,
    textSecondary: IvyPalette.lightGray,
    textTertiary: IvyPalette.grayBright,
    icon: IvyPalette.lightGray,
    overlay: withOpacity('#000000', Opacity.strong),
    divider: IvyPalette.darkGray,
    pure: '#000000',
    pureInverse: '#FFFFFF',
    onPrimary: IvyPalette.black,
    onHighContrastSurface: '#FAFAFC',
    onLowContrastSurface: '#1C1C1F',
  },
};

const EditorialTheme: { light: ThemeDefinition; dark: ThemeDefinition } = {
  light: {
    primary: EditorialPalette.slateBlueInk,
    primaryLight: EditorialPalette.slateBlueDim,
    success: EditorialPalette.greenInk,
    successLight: EditorialPalette.greenDim,
    warning: EditorialPalette.amberInk,
    warningLight: EditorialPalette.amberDim,
    error: EditorialPalette.red,
    errorLight: '#FADBD8', // Pale red fill; redDim is too strong for a tint
    asset: EditorialPalette.blueInk,
    assetLight: EditorialPalette.blueDim,
    liability: EditorialPalette.amberInk,
    equity: EditorialPalette.greenInk,
    income: EditorialPalette.greenInk,
    expense: EditorialPalette.red,
    transfer: EditorialPalette.purple,
    background: EditorialPalette.background,
    surface: EditorialPalette.surface,
    surfaceSecondary: EditorialPalette.surfaceHighlight,
    border: '#D5D8DC',
    text: EditorialPalette.textPrimary,
    textSecondary: '#5D6D7E',
    textTertiary: EditorialPalette.mutedInk,
    icon: '#5D6D7E',
    overlay: withOpacity('#2C3E50', Opacity.medium),
    divider: '#D5D8DC',
    pure: '#FFFFFF',
    pureInverse: '#000000',
    onPrimary: '#FFFFFF',
    onHighContrastSurface: '#ECF0F1',
    onLowContrastSurface: '#1C2833',
  },
  dark: {
    primary: EditorialPalette.slateBlueBright, // Lighter slate blue for dark bg
    primaryLight: '#1F3044',
    success: '#2ECC71',
    successLight: '#1A3D2B',
    warning: EditorialPalette.amberBright,
    warningLight: '#3D2A1A',
    error: EditorialPalette.redBright,
    errorLight: '#3D1A1A',
    asset: EditorialPalette.blueBright,
    assetLight: '#1A2D3D',
    liability: EditorialPalette.amberBright,
    equity: '#2ECC71',
    income: '#2ECC71',
    expense: EditorialPalette.redBright,
    transfer: EditorialPalette.purpleBright,
    background: '#1C2833', // Deep Slate inverted for dark
    surface: '#253545',
    surfaceSecondary: '#2E4053',
    border: '#34495E',
    text: '#ECF0F1',
    textSecondary: '#AAB7B8',
    textTertiary: EditorialPalette.mutedBright,
    icon: '#AAB7B8',
    overlay: withOpacity('#000000', Opacity.heavy),
    divider: '#34495E',
    pure: '#000000',
    pureInverse: '#FFFFFF',
    onPrimary: EditorialPalette.slateDeep,
    onHighContrastSurface: '#ECF0F1',
    onLowContrastSurface: '#1C2833',
  },
};

const GoldObsidianTheme: { light: ThemeDefinition; dark: ThemeDefinition } = {
  light: {
    primary: GoldObsidianPalette.goldInk,
    primaryLight: '#F7F2E8',
    success: GoldObsidianPalette.goldInk,
    successLight: '#F7F2E8',
    warning: GoldObsidianPalette.orangeInk,
    warningLight: '#FFF5E5',
    error: GoldObsidianPalette.red,
    errorLight: '#FFE5E5',
    asset: GoldObsidianPalette.blueInk,
    assetLight: '#FDF7E8',
    liability: GoldObsidianPalette.orangeInk,
    equity: GoldObsidianPalette.goldInk,
    income: GoldObsidianPalette.emeraldInk,
    expense: GoldObsidianPalette.red,
    transfer: GoldObsidianPalette.purple,
    background: '#FDFBF7', // Warm paper
    surface: '#FFFFFF',
    surfaceSecondary: '#F5F2ED',
    border: '#E8E4DE',
    text: '#1C1917', // Obsidian text
    textSecondary: '#6B6864',
    textTertiary: GoldObsidianPalette.mutedInk,
    icon: '#6B6864',
    overlay: withOpacity('#0A0C10', Opacity.medium),
    divider: '#E8E4DE',
    pure: '#FFFFFF',
    pureInverse: '#000000',
    onPrimary: GoldObsidianPalette.white,
    onHighContrastSurface: '#F0EDE8',
    onLowContrastSurface: '#1C1917',
  },
  dark: {
    primary: GoldObsidianPalette.gold,
    primaryLight: GoldObsidianPalette.goldDim,
    success: GoldObsidianPalette.gold,
    successLight: GoldObsidianPalette.goldDim,
    warning: GoldObsidianPalette.bronzeBright,
    warningLight: '#3D2A1A',
    error: GoldObsidianPalette.redBright,
    errorLight: '#3D1A1A',
    asset: GoldObsidianPalette.blueBright,
    assetLight: GoldObsidianPalette.blueDim,
    liability: GoldObsidianPalette.bronzeBright,
    equity: GoldObsidianPalette.gold,
    income: GoldObsidianPalette.green,
    expense: GoldObsidianPalette.redBright,
    transfer: GoldObsidianPalette.purpleBright,
    background: GoldObsidianPalette.background,
    surface: GoldObsidianPalette.surface,
    surfaceSecondary: GoldObsidianPalette.surfaceHighlight,
    border: GoldObsidianPalette.surfaceHighlight,
    text: GoldObsidianPalette.textPrimary,
    textSecondary: GoldObsidianPalette.textSecondaryBright,
    textTertiary: GoldObsidianPalette.mutedBright,
    icon: GoldObsidianPalette.textSecondary,
    overlay: withOpacity('#000000', Opacity.strong),
    divider: GoldObsidianPalette.surfaceHighlight,
    pure: '#000000',
    pureInverse: '#FFFFFF',
    onPrimary: '#0A0C10',
    onHighContrastSurface: '#F0EDE8',
    onLowContrastSurface: '#1C1917',
  },
};

// === THEME REGISTRY ===
const ThemeDefinitions: Record<ThemeId, { light: ThemeDefinition; dark: ThemeDefinition }> = {
  [ThemeIds.DEEP_SPACE]: DeepSpaceTheme,
  [ThemeIds.IVY]: IvyTheme,
  [ThemeIds.EDITORIAL]: EditorialTheme,
  [ThemeIds.GOLD_OBSIDIAN]: GoldObsidianTheme,
};

// Resolved once, so each theme object keeps a stable identity for memo and callback deps.
export const ThemeSchemes: Record<ThemeId, { light: Theme; dark: Theme }> = Object.fromEntries(
  (Object.keys(ThemeDefinitions) as ThemeId[]).map(themeId => [
    themeId,
    {
      light: resolveThemeDefinition(ThemeDefinitions[themeId].light, 'light'),
      dark: resolveThemeDefinition(ThemeDefinitions[themeId].dark, 'dark'),
    },
  ]),
) as Record<ThemeId, { light: Theme; dark: Theme }>;

// Helper to resolve theme colors
export const getThemeColors = (themeId: ThemeId, mode: ThemeMode): Theme => {
  const scheme = ThemeSchemes[themeId] || ThemeSchemes[ThemeIds.DEEP_SPACE];
  return scheme[mode];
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
