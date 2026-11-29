import type { ReactNode } from 'react';
import type { ColorValue, ViewProps, ViewStyle } from 'react-native';

type NavigationRoleProps = Pick<ViewProps, 'accessibilityRole' | 'role'>;

export type PrimaryNavigationPresentation = {
  backBehavior: 'none' | 'fullHistory';
  footerKey: (routeName: string) => string | undefined;
  tabListProps: NavigationRoleProps;
  pagePickerProps: NavigationRoleProps;
  supportsPageSwipe: boolean;
  addMenuRole?: ViewProps['accessibilityRole'];
  addActionRole: NonNullable<ViewProps['accessibilityRole']>;
};

export type PrimaryDestinationProps = {
  routeName: string;
  current: boolean;
  onPress: () => void;
  accessibilityLabel: string;
  testID: string;
  style: ViewProps['style'];
  children: ReactNode;
} & (
  | {
      kind: 'tab';
      disabled: boolean;
      accessibilityHint: string;
      onLongPress: () => void;
    }
  | { kind: 'page'; pressedColor: ColorValue }
);

export type NavigationDrawerFrameProps = {
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
  onRequestClose: () => void;
  swipeEnabled: boolean;
  swipeEdgeWidth: number;
  drawerStyle: ViewStyle;
  drawerContent: ReactNode;
  children: ReactNode;
};
