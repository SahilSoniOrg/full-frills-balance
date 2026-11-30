/**
 * App shell composition: boot, lock, restart, and onboarding providers.
 * Import machine hooks from their owner files, not from here.
 */

import { AppLockContext, AppLockProvider } from '@/src/contexts/app-shell/AppLockProvider';
import type { AppLockValue } from '@/src/contexts/app-shell/AppLockProvider';
import {
  AppOnboardingContext,
  AppOnboardingProvider,
} from '@/src/contexts/app-shell/AppOnboardingProvider';
import type { AppOnboardingValue } from '@/src/contexts/app-shell/AppOnboardingProvider';
import { AppReadyContext, AppReadyProvider } from '@/src/contexts/app-shell/AppReadyProvider';
import type { AppReadyValue } from '@/src/contexts/app-shell/AppReadyProvider';
import { AppRestartContext, AppRestartProvider } from '@/src/contexts/app-shell/AppRestartProvider';
import type { AppRestartValue } from '@/src/contexts/app-shell/AppRestartProvider';
import {
  ResolvedThemeProvider,
  ThemeOverride,
  useThemeOverride,
  type ThemeOverrideValue,
} from '@/src/contexts/ThemeContext';
import React from 'react';

export type AppShellValue = AppReadyValue & AppLockValue & AppRestartValue & AppOnboardingValue;

export { ThemeOverride, useThemeOverride, type ThemeOverrideValue };

/** Test helper: feed one mock object into the four shell contexts. */
export function AppShellTestProvider({
  value,
  children,
}: {
  value: AppShellValue;
  children: React.ReactNode;
}) {
  return (
    <AppReadyContext.Provider value={value}>
      <ResolvedThemeProvider>
        <AppLockContext.Provider value={value}>
          <AppRestartContext.Provider value={value}>
            <AppOnboardingContext.Provider value={value}>{children}</AppOnboardingContext.Provider>
          </AppRestartContext.Provider>
        </AppLockContext.Provider>
      </ResolvedThemeProvider>
    </AppReadyContext.Provider>
  );
}

export function UIProvider({ children }: { children: React.ReactNode }) {
  return (
    <AppReadyProvider>
      <ResolvedThemeProvider>
        <AppLockProvider>
          <AppRestartProvider>
            <AppOnboardingProvider>{children}</AppOnboardingProvider>
          </AppRestartProvider>
        </AppLockProvider>
      </ResolvedThemeProvider>
    </AppReadyProvider>
  );
}
