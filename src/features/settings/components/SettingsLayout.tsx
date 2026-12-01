import { ScreenWithChrome } from '@/src/components/layout/ScreenWithChrome';
import type {
  NavBackIcon,
  ScreenChrome,
  ScreenFabChrome,
} from '@/src/components/layout/screenChrome';
import { FocusProvider } from '@/src/components/shared/FocusTarget';
import { Layout } from '@/src/constants';
import { Box, Stack } from '@/src/design-system';
import { SettingsFooter } from '@/src/features/settings/components/SettingsFooter';
import { useCopyTone } from '@/src/hooks/useCopyTone';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { useLocalSearchParams } from 'expo-router';
import React, { useRef } from 'react';
import type { ScrollViewProps } from 'react-native';
import type { ScrollView } from 'react-native-gesture-handler';
import type { Edge } from 'react-native-safe-area-context';

interface SettingsLayoutProps {
  title: string;
  headerActions?: React.ReactNode;
  fab?: ScreenFabChrome;
  showBack?: boolean;
  backIcon?: NavBackIcon;
  scrollable?: boolean;
  children: React.ReactNode;
  edges?: Edge[];
  hideFooter?: boolean;
  scrollViewProps?: ScrollViewProps;
}

export function SettingsLayout({
  title,
  headerActions,
  fab,
  showBack = true,
  backIcon,
  scrollable = true,
  children,
  edges,
  hideFooter = false,
  scrollViewProps,
}: SettingsLayoutProps) {
  useCopyTone();
  const { focus } = useLocalSearchParams<{ focus?: string }>();
  const scrollViewRef = useRef<ScrollView>(null);
  const scrollOffsetRef = useRef(0);
  // Settings is a pushed destination; chrome is usually nav-style. `showBack`
  // remains for rare full-screen settings shells that still omit the back control.
  const chrome: ScreenChrome = showBack
    ? {
        kind: 'nav',
        screenTitle: title,
        backIcon,
        onBack: AppNavigation.back,
        headerActions,
        fab,
      }
    : { kind: 'plain', screenTitle: title, headerActions };

  return (
    <FocusProvider targetId={focus} scrollViewRef={scrollViewRef} scrollOffsetRef={scrollOffsetRef}>
      <ScreenWithChrome
        chrome={chrome}
        keyboardAvoiding
        scrollable={scrollable}
        edges={edges}
        scrollViewProps={{
          testID: 'settings-scroll',
          ...scrollViewProps,
          onScroll: event => {
            scrollOffsetRef.current = event.nativeEvent.contentOffset.y;
            scrollViewProps?.onScroll?.(event);
          },
          scrollEventThrottle: scrollViewProps?.scrollEventThrottle ?? 16,
          contentContainerStyle: [
            fab ? { paddingBottom: Layout.listBottomInset.tab } : null,
            scrollViewProps?.contentContainerStyle,
          ],
        }}
        scrollViewRef={scrollViewRef}
      >
        <Box padding="lg" paddingVertical="md" flex={scrollable ? undefined : 1}>
          <Stack gap="xl" flex={scrollable ? undefined : 1}>
            {children}
            {!hideFooter && <SettingsFooter />}
          </Stack>
        </Box>
      </ScreenWithChrome>
    </FocusProvider>
  );
}
