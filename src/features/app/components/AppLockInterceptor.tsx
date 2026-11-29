import { Icon, AppButton, AppText, IconTile } from '@/src/components/core';
import { Screen } from '@/src/components/layout';
import { Opacity, Scale, Spacing } from '@/src/constants';
import { AppConfig } from '@/src/constants/app-config';
import { useAppLock } from '@/src/contexts/app-shell/AppLockProvider';
import { usePrivacyPrefs } from '@/src/hooks/usePrivacyPrefs';
import { useReducedMotion } from '@/src/hooks/use-reduced-motion';
import { useTheme } from '@/src/hooks/use-theme';
import { useAppLockEngine } from '@/src/features/app/hooks/useAppLockEngine';
import { logger } from '@/src/services/observability/logger';
import { MotiView } from 'moti';
import { allowScreenCaptureAsync, preventScreenCaptureAsync } from 'expo-screen-capture';
import React, { useEffect } from 'react';
import { Modal, Platform, StyleSheet, View } from 'react-native';

export function AppLockInterceptor({ children }: { children: React.ReactNode }) {
  const { isAppCurrentlyLocked } = useAppLock();
  const { theme } = useTheme();
  const reduceMotion = useReducedMotion();

  // Use the extracted logic engine
  const { isAuthenticating, error, authenticate } = useAppLockEngine();

  // BULLETPROOF CONDITIONAL PRIVACY:
  // We only block screenshots while the app is locked or in the task switcher.
  // This allows normal user screenshots inside the app without compromising
  // switcher security (black screen).
  useEffect(() => {
    if (Platform.OS === 'web') return;

    const applyPrivacy = async () => {
      try {
        if (isAppCurrentlyLocked) {
          await preventScreenCaptureAsync();
        } else {
          await allowScreenCaptureAsync();
        }
      } catch (err) {
        logger.warn('[AppLockInterceptor] Screen capture toggle failed:', { error: err });
      }
    };
    applyPrivacy();
  }, [isAppCurrentlyLocked]);

  return (
    <View style={[styles.root, { backgroundColor: theme.surface }]}>
      {/* Keep bootstrap and gates mounted so authentication cannot block hydration. */}
      <View style={styles.contentContainer}>{children}</View>

      {/* 
        The native Modal shell for the Lock Screen.
        Using native Modal is mandatory for iOS deep-link security layering.
      */}
      <Modal
        visible={isAppCurrentlyLocked}
        transparent={false}
        animationType={reduceMotion || Platform.OS !== 'ios' ? 'none' : 'fade'}
        statusBarTranslucent
      >
        <View style={[styles.root, { backgroundColor: theme.surface }]}>
          <MotiView
            from={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={
              reduceMotion
                ? { type: 'timing', duration: 0 }
                : { type: 'timing', duration: AppConfig.timing.appLockFadeDurationMs }
            }
            style={[StyleSheet.absoluteFill, { backgroundColor: theme.surface }]}
          >
            <Screen withPadding>
              <View style={styles.container}>
                <MotiView
                  from={{ scale: Opacity.strong, opacity: Opacity.solid * 0 }}
                  animate={{ scale: Opacity.solid, opacity: Opacity.solid }}
                  transition={
                    reduceMotion
                      ? { type: 'timing', duration: 0 }
                      : { type: 'timing', duration: 400, delay: 100 }
                  }
                  style={styles.iconContainer}
                >
                  <IconTile icon={Icon.Lock} tint="text" size="hero" shape="circle" />
                </MotiView>

                <AppText variant="title" weight="bold" style={styles.title}>
                  App Locked
                </AppText>

                {/* FAILURE UI FEEDBACK: Providing clear reasons if lock persists */}
                <AppText variant="body" color="secondary" style={styles.subtitle}>
                  {error || 'Authenticate to access your finances'}
                </AppText>

                <View style={{ marginTop: Spacing.xs, gap: Spacing.md }}>
                  <AppButton
                    onPress={authenticate}
                    variant="primary"
                    size="lg"
                    loading={isAuthenticating}
                  >
                    Unlock
                  </AppButton>
                </View>
              </View>
            </Screen>
          </MotiView>
        </View>
      </Modal>
    </View>
  );
}

/** Delay financial screens until the first unlock; preserve them across later locks. */
export function AppLockContent({ children }: { children: React.ReactNode }) {
  const { isAppLockEnabled } = usePrivacyPrefs();
  const { hasUnlockedThisSession, isAppCurrentlyLocked } = useAppLock();
  const reduceMotion = useReducedMotion();
  if (isAppLockEnabled && !hasUnlockedThisSession) return null;

  return (
    <MotiView
      animate={{
        opacity: isAppCurrentlyLocked ? Opacity.none : Opacity.solid,
        scale: isAppCurrentlyLocked ? Scale.press : Scale.identity,
      }}
      transition={
        reduceMotion
          ? { type: 'timing', duration: 0 }
          : { type: 'timing', duration: AppConfig.timing.appLockFadeDurationMs }
      }
      style={styles.contentContainer}
    >
      {children}
    </MotiView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  contentContainer: {
    flex: 1,
  },
  container: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: Spacing.xl,
  },
  iconContainer: {
    marginBottom: Spacing.xl,
  },
  title: {
    marginBottom: Spacing.md,
    textAlign: 'center',
  },
  subtitle: {
    marginBottom: Spacing.xxl,
    textAlign: 'center',
    maxWidth: 240,
  },
});
