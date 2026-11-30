import { AppButton } from '@/src/components/core';
import { Box } from '@/src/design-system';
import { SetupPageFrame } from '@/src/features/setup/components/SetupPageFrame';
import { ONBOARDING_STRINGS as copy } from '@/src/constants/copy/domains/onboardingStrings';
import React from 'react';

interface WorkplaceSetupLayoutProps {
  currentStep: number;
  totalSteps: number;
  stepName?: string;
  children: React.ReactNode;
  edges?: ('top' | 'bottom' | 'left' | 'right')[];
  keyboardAvoiding?: boolean;
  backAction?: () => void;
  backDisabled?: boolean;
  testID?: string;
}

export function WorkplaceSetupLayout({
  currentStep,
  totalSteps,
  stepName = copy.progressSetup,
  children,
  edges = ['top', 'bottom'],
  keyboardAvoiding = true,
  backAction,
  backDisabled = false,
  testID,
}: WorkplaceSetupLayoutProps) {
  return (
    <SetupPageFrame
      testID={testID}
      edges={edges}
      keyboardAvoiding={keyboardAvoiding}
      progress={{
        label: copy.stageProgress(currentStep, totalSteps, stepName),
        current: currentStep,
        total: totalSteps,
      }}
    >
      <Box flex={1}>{children}</Box>
      {backAction ? (
        <AppButton variant="ghost" onPress={backAction} disabled={backDisabled}>
          {copy.back}
        </AppButton>
      ) : null}
    </SetupPageFrame>
  );
}
