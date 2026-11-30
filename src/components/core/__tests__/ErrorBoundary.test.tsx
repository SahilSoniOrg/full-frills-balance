import { ErrorBoundary, getFallbackTheme } from '@/src/components/core/ErrorBoundary';
import { ThemeIds, ThemeSchemes } from '@/src/constants';
import { preferences } from '@/src/services/preferences';
import { render, screen } from '@testing-library/react-native';
import React from 'react';
import { Appearance, StyleSheet, View } from 'react-native';

jest.mock('@/src/services/analytics', () => ({
  analytics: { captureAppError: jest.fn() },
}));

jest.mock('@/src/services/observability/logger', () => ({
  logger: { error: jest.fn(), warn: jest.fn() },
}));

jest.mock('@/src/services/BugReportService', () => ({
  BugReportService: { shareReport: jest.fn(), saveReport: jest.fn() },
}));

function ThrowingChild(): React.ReactElement {
  throw new Error('boom');
}

describe('ErrorBoundary fallback theme', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('prefers the persisted themeId and explicit light/dark preference', () => {
    jest.spyOn(Appearance, 'getColorScheme').mockReturnValue('dark');
    jest.spyOn(preferences, 'getSnapshot').mockReturnValue({
      ...preferences.getSnapshot(),
      themeId: ThemeIds.IVY,
      theme: 'light',
    });

    expect(getFallbackTheme()).toBe(ThemeSchemes[ThemeIds.IVY].light);
  });

  it('respects device color scheme when theme preference is system', () => {
    const schemeSpy = jest.spyOn(Appearance, 'getColorScheme').mockReturnValue('light');
    jest.spyOn(preferences, 'getSnapshot').mockReturnValue({
      ...preferences.getSnapshot(),
      themeId: ThemeIds.EDITORIAL,
      theme: 'system',
    });

    expect(getFallbackTheme()).toBe(ThemeSchemes[ThemeIds.EDITORIAL].light);

    schemeSpy.mockReturnValue('dark');
    expect(getFallbackTheme()).toBe(ThemeSchemes[ThemeIds.EDITORIAL].dark);
  });

  it('falls back to Deep Space if reading preferences fails', () => {
    jest.spyOn(Appearance, 'getColorScheme').mockReturnValue('light');
    jest.spyOn(preferences, 'getSnapshot').mockImplementation(() => {
      throw new Error('mmkv unavailable');
    });

    expect(getFallbackTheme()).toBe(ThemeSchemes[ThemeIds.DEEP_SPACE].light);
  });

  it('renders fallback UI with the resolved persisted theme', () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    jest.spyOn(Appearance, 'getColorScheme').mockReturnValue('dark');
    jest.spyOn(preferences, 'getSnapshot').mockReturnValue({
      ...preferences.getSnapshot(),
      themeId: ThemeIds.GOLD_OBSIDIAN,
      theme: 'light',
    });

    render(
      <ErrorBoundary>
        <ThrowingChild />
      </ErrorBoundary>,
    );

    const title = screen.getByText('Something went wrong');
    const container = screen.UNSAFE_getAllByType(View)[0];
    expect(StyleSheet.flatten(container.props.style).backgroundColor).toBe(
      ThemeSchemes[ThemeIds.GOLD_OBSIDIAN].light.background,
    );
    expect(StyleSheet.flatten(title.props.style).color).toBe(
      ThemeSchemes[ThemeIds.GOLD_OBSIDIAN].light.text,
    );
  });
});
