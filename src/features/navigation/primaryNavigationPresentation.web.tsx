import { ModalBackdrop } from '@/src/components/overlays/ModalBackdrop';
import { ModalHost } from '@/src/components/overlays/ModalHost';
import { AppConfig, ChromeMotion, Opacity } from '@/src/constants';
import { Box, FadeIn } from '@/src/design-system';
import { useTheme } from '@/src/hooks/use-theme';
import { PlatformPressable, useLinkBuilder } from 'expo-router/react-navigation';
import type { ReactNode } from 'react';
import { View } from 'react-native';
import type {
  NavigationDrawerFrameProps,
  PrimaryDestinationProps,
  PrimaryNavigationPresentation,
} from './primaryNavigationPresentation.types';

export const primaryNavigationPresentation: PrimaryNavigationPresentation = {
  backBehavior: 'fullHistory',
  footerKey: () => undefined,
  tabListProps: { role: 'navigation' },
  pagePickerProps: { role: 'navigation' },
  supportsPageSwipe: false,
  addActionRole: 'button',
};

export function PrimaryPagerFooter({ children }: { children: ReactNode }) {
  return <View>{children}</View>;
}

export const useNavigationBack = (_enabled: boolean, _onBack: () => boolean): void => undefined;

export function PrimaryDestination(props: PrimaryDestinationProps) {
  const { routeName, onPress, accessibilityLabel, testID, style, children, current } = props;
  const { buildHref } = useLinkBuilder();
  const { theme } = useTheme();
  const currentPage = { 'aria-current': current ? 'page' : undefined };
  const control = { accessibilityLabel, testID, style };

  if (props.kind === 'tab' && props.disabled) {
    return (
      <View {...control} accessibilityRole="link" aria-disabled tabIndex={-1}>
        {children}
      </View>
    );
  }

  return (
    <PlatformPressable
      {...control}
      {...currentPage}
      href={buildHref(routeName)}
      onPress={onPress}
      hoverEffect={{ color: theme.text }}
      pressOpacity={props.kind === 'tab' ? Opacity.heavy : undefined}
    >
      {children}
    </PlatformPressable>
  );
}

export function NavigationDrawerFrame({
  open,
  onRequestClose,
  drawerStyle,
  drawerContent,
  children,
}: NavigationDrawerFrameProps) {
  return (
    <>
      {children}
      <ModalHost
        visible={open}
        transparent
        animationType="none"
        dialogTitle={AppConfig.strings.navigation.drawerTitle}
        onRequestClose={onRequestClose}
      >
        <Box flex={1} background="overlay">
          <ModalBackdrop onPress={onRequestClose} />
          <FadeIn
            fromY={0}
            duration={ChromeMotion.fade.duration}
            style={{ ...drawerStyle, height: '100%' }}
          >
            {drawerContent}
          </FadeIn>
        </Box>
      </ModalHost>
    </>
  );
}
