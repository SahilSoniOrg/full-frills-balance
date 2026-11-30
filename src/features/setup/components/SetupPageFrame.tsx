import { AppConfig } from '@/src/constants';
import { Box, Page, SetupProgressBar } from '@/src/design-system';
import type { BoxProps, PageProps, SetupProgressBarProps } from '@/src/design-system';
import type { ReactNode } from 'react';

type SetupPageFrameProps = Pick<PageProps, 'testID' | 'edges' | 'keyboardAvoiding'> & {
  children: ReactNode;
  progress?: SetupProgressBarProps;
  minHeight?: BoxProps['minHeight'];
};

export function SetupPageFrame({
  children,
  testID,
  edges,
  keyboardAvoiding,
  progress,
  minHeight,
}: SetupPageFrameProps) {
  return (
    <Page testID={testID} edges={edges} keyboardAvoiding={keyboardAvoiding}>
      <Box flex={1} minHeight={minHeight}>
        <Box paddingHorizontal="lg" paddingTop={0} paddingBottom="sm" flex={1}>
          <Box
            maxWidth={AppConfig.layout.maxContentWidth}
            width="100%"
            alignSelf="center"
            flex={1}
            minHeight={minHeight}
          >
            {progress ? (
              <Box paddingTop="lg" paddingBottom="sm">
                <SetupProgressBar {...progress} />
              </Box>
            ) : null}
            {children}
          </Box>
        </Box>
      </Box>
    </Page>
  );
}
