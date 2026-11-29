import { SafeAreaFrame, useAvailableSafeAreaEdges } from './SafeArea';
import { Layout, Spacing, SpacingKey, Theme } from '@/src/constants/design-tokens';
import { useTheme } from '@/src/hooks/use-theme';
import { StatusBar } from 'expo-status-bar';
import React from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollViewProps,
  StyleSheet,
  ViewProps,
  type KeyboardAvoidingViewProps,
} from 'react-native';
import type { ScrollView } from 'react-native-gesture-handler';
import { KeyboardAwareScrollView } from './KeyboardAwareScrollView';
import type { Edge } from 'react-native-safe-area-context';
import { Box } from './Box';
import { useKeyboard } from './Keyboard';

const pageLayout = Platform.select<{
  formMaxWidth?: number;
  keyboardBehavior?: KeyboardAvoidingViewProps['behavior'];
}>({
  web: { formMaxWidth: Layout.form.maxWidth },
  ios: { keyboardBehavior: 'padding' },
  default: {},
});

export type PageProps = ViewProps & {
  children: React.ReactNode;
  background?: keyof Theme | string;
  safeArea?: boolean;
  edges?: Edge[];
  scrollable?: boolean;
  keyboardAvoiding?: boolean;
  padding?: SpacingKey;
  paddingX?: SpacingKey;
  paddingY?: SpacingKey;
  header?: React.ReactNode;
  footer?: React.ReactNode;
  bodyWidth?: 'form';
  scrollViewProps?: ScrollViewProps;
  scrollViewRef?: React.Ref<ScrollView>;
  statusBar?: 'light' | 'dark' | 'auto';
  keyboardVerticalOffset?: number;
};

const PageKeyboardContext = React.createContext({ isKeyboardVisible: false });

/** Keyboard visibility as tracked by the nearest `keyboardAvoiding` Page; always false otherwise. */
export const usePageKeyboard = () => React.useContext(PageKeyboardContext);

export const Page = ({
  children,
  background = 'background',
  safeArea = true,
  edges = ['top', 'bottom', 'left', 'right'],
  scrollable = false,
  keyboardAvoiding = false,
  padding,
  paddingX,
  paddingY,
  header,
  footer,
  bodyWidth,
  scrollViewProps,
  scrollViewRef,
  statusBar = 'auto',
  keyboardVerticalOffset,
  style,
  ...props
}: PageProps) => {
  const { theme, themeMode } = useTheme();
  const { isKeyboardVisible } = useKeyboard(keyboardAvoiding);
  const keyboardContext = React.useMemo(() => ({ isKeyboardVisible }), [isKeyboardVisible]);

  const resolvedStatusBar =
    statusBar === 'auto' ? (themeMode === 'dark' ? 'light' : 'dark') : statusBar;

  const backgroundColor = React.useMemo(() => {
    return background in theme ? theme[background as keyof Theme] : background;
  }, [background, theme]);

  const content = (
    <Box
      flex={1}
      padding={padding}
      paddingHorizontal={paddingX}
      paddingVertical={paddingY}
      style={style}
      {...props}
    >
      {children}
    </Box>
  );

  const wrappedContent = scrollable ? (
    <KeyboardAwareScrollView
      keyboardAware={keyboardAvoiding}
      ref={scrollViewRef}
      keyboardShouldPersistTaps="handled"
      testID="page-scroll"
      {...scrollViewProps}
      style={[styles.scrollView, scrollViewProps?.style]}
      contentContainerStyle={[
        styles.scrollContent,
        { paddingBottom: Spacing.xxl },
        scrollViewProps?.contentContainerStyle,
      ]}
    >
      {content}
    </KeyboardAwareScrollView>
  ) : (
    content
  );

  const pageBody = (
    <>
      <Box flex={1}>{wrappedContent}</Box>
      {footer}
    </>
  );
  const maxBodyWidth = bodyWidth === 'form' ? pageLayout.formMaxWidth : undefined;
  const body =
    maxBodyWidth === undefined ? (
      pageBody
    ) : (
      <Box flex={1} width="100%" maxWidth={maxBodyWidth} alignSelf="center">
        {pageBody}
      </Box>
    );

  // Android already resizes the activity via windowSoftInputMode="adjustResize".
  // Applying KeyboardAvoidingView's height behavior on top of that double-compensates
  // the keyboard and lifts footers too far from the bottom edge.
  const keyboardBehavior = keyboardAvoiding ? pageLayout.keyboardBehavior : undefined;
  const availableEdges = useAvailableSafeAreaEdges(edges);
  const containerEdges =
    keyboardAvoiding && isKeyboardVisible
      ? availableEdges.filter(edge => edge !== 'bottom')
      : availableEdges;

  return (
    <PageKeyboardContext.Provider value={keyboardContext}>
      <SafeAreaFrame
        enabled={safeArea}
        edges={containerEdges}
        style={[styles.container, { backgroundColor }]}
      >
        <StatusBar style={resolvedStatusBar as 'light' | 'dark' | 'auto'} />
        {header}
        {keyboardBehavior ? (
          <KeyboardAvoidingView
            behavior={keyboardBehavior}
            keyboardVerticalOffset={keyboardVerticalOffset}
            style={styles.keyboardContainer}
          >
            {body}
          </KeyboardAvoidingView>
        ) : (
          body
        )}
      </SafeAreaFrame>
    </PageKeyboardContext.Provider>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
  },
  keyboardContainer: {
    flex: 1,
  },
});
