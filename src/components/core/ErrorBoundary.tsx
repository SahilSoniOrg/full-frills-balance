/**
 * ErrorBoundary Component
 *
 * Catches JavaScript errors in child component tree and displays fallback UI.
 * Logs errors via the logger utility.
 *
 * Note: Class components can't use hooks or contexts, so the fallback reads the
 * persisted theme preferences synchronously (falling back to the device scheme
 * and Deep Space tokens). This is intentional - the error boundary must work
 * even when context fails.
 */

import {
  getThemeColors,
  isThemeId,
  Shape,
  Spacing,
  ThemeIds,
  ThemeSchemes,
  Typography,
  type Theme,
} from '@/src/constants';
import { analytics } from '@/src/services/analytics';
import { BugReportService } from '@/src/services/BugReportService';
import { logger } from '@/src/services/observability/logger';
import { preferences } from '@/src/services/preferences';
import React, { Component, ReactNode } from 'react';
import { Appearance, Pressable, StyleSheet, Text, View } from 'react-native';

interface ErrorBoundaryProps {
  children: ReactNode;
  fallback?: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

function getSafeDeviceMode(): 'light' | 'dark' {
  try {
    return Appearance.getColorScheme() === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

/** Persisted theme + mode at render time; falls back to device scheme and Deep Space. */
export function getFallbackTheme(): Theme {
  const deviceMode = getSafeDeviceMode();
  try {
    const snapshot = preferences.getSnapshot();
    const themeId = isThemeId(snapshot?.themeId) ? snapshot.themeId : ThemeIds.DEEP_SPACE;
    const pref = snapshot?.theme;
    const mode = pref === 'light' || pref === 'dark' ? pref : deviceMode;
    return getThemeColors(themeId, mode);
  } catch {
    return ThemeSchemes[ThemeIds.DEEP_SPACE][deviceMode];
  }
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    logger.error('Uncaught error in component tree', error, {
      componentStack: errorInfo.componentStack,
    });
    analytics.captureAppError(error, errorInfo.componentStack || undefined);
  }

  handleReset = () => {
    this.setState({ hasError: false, error: null });
  };

  render() {
    if (this.state.hasError) {
      if (this.props.fallback) {
        return this.props.fallback;
      }

      const theme = getFallbackTheme();

      return (
        <View style={[styles.container, { backgroundColor: theme.background }]}>
          <Text style={[styles.emoji, { color: theme.text }]}>😕</Text>
          <Text style={[styles.title, { color: theme.text }]}>Something went wrong</Text>
          <Text style={[styles.message, { color: theme.textSecondary }]}>
            An unexpected error occurred. Please try again.
          </Text>
          {__DEV__ && this.state.error && (
            <Text
              style={[styles.errorDetails, { color: theme.error, backgroundColor: theme.surface }]}
            >
              {this.state.error.message}
            </Text>
          )}
          <Pressable
            style={[styles.button, { backgroundColor: theme.primary }]}
            onPress={this.handleReset}
          >
            <Text style={[styles.buttonText, { color: theme.onPrimary }]}>Try Again</Text>
          </Pressable>

          <Pressable
            style={[styles.button, styles.secondaryButton, { borderColor: theme.border }]}
            onPress={() => BugReportService.shareReport(this.state.error || undefined)}
          >
            <Text style={[styles.buttonText, { color: theme.textSecondary }]}>Report Bug</Text>
          </Pressable>

          <Pressable
            style={[styles.button, styles.secondaryButton, { borderColor: theme.border }]}
            onPress={() => BugReportService.saveReport(this.state.error || undefined)}
          >
            <Text style={[styles.buttonText, { color: theme.textSecondary }]}>Save Report</Text>
          </Pressable>
        </View>
      );
    }

    return this.props.children;
  }
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: Spacing.xxl,
  },
  emoji: {
    fontSize: Typography.sizes.hero,
    marginBottom: Spacing.lg,
  },
  title: {
    fontSize: Typography.sizes.xxl,
    fontFamily: Typography.fonts.heading,
    marginBottom: Spacing.sm,
    textAlign: 'center',
  },
  message: {
    fontSize: Typography.sizes.base,
    fontFamily: Typography.fonts.regular,
    textAlign: 'center',
    marginBottom: Spacing.xxl,
  },
  errorDetails: {
    fontSize: Typography.sizes.xs,
    fontFamily: Typography.fonts.regular,
    textAlign: 'center',
    marginBottom: Spacing.xxl,
    padding: Spacing.md,
    borderRadius: Shape.radius.sm,
    maxWidth: '100%',
  },
  button: {
    paddingHorizontal: Spacing.xxxl,
    paddingVertical: Spacing.md,
    borderRadius: Shape.radius.sm,
  },
  buttonText: {
    fontSize: Typography.sizes.base,
    fontFamily: Typography.fonts.subheading,
  },
  secondaryButton: {
    backgroundColor: 'transparent',
    borderWidth: 1,
    marginTop: Spacing.md,
  },
});
