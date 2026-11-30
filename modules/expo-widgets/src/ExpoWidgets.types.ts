export type SafeToSpendSnapshot = {
  amount: number;
  currencyCode: string;
  formattedAmount: string;
  title: string;
  subtitle: string;
  updatedAt: number;
};

export type WidgetThemeAppearance = 'system' | 'light' | 'dark';

export type WidgetThemeSnapshot = {
  themeId: string;
  themeMode: 'light' | 'dark';
  backgroundStartColor: string;
  titleColor: string;
  primaryTextColor: string;
  secondaryTextColor: string;
  actionIconColor: string;
  incomeAccentColor: string;
  expenseAccentColor: string;
  transferAccentColor: string;
};

export type WidgetThemeSchemes = {
  light: WidgetThemeSnapshot;
  dark: WidgetThemeSnapshot;
};

export type WidgetDataSnapshot = {
  workplaceId?: string;
  workplaces?: { id: string; name: string }[];
  safeToSpendByWorkplace?: Record<string, SafeToSpendSnapshot>;
  safeToSpend?: SafeToSpendSnapshot;
  theme?: WidgetThemeSnapshot;
  themePreference?: WidgetThemeAppearance;
  themeSchemes?: WidgetThemeSchemes;
  isPrivacyEnabled?: boolean;
};
