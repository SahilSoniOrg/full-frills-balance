import { KeyboardAwareScrollView } from '@/src/design-system/KeyboardAwareScrollView';
import { AppButton, AppInput, AppText } from '@/src/components/core';
import { PrivacyAcknowledgementSheet } from '@/src/components/legal/PrivacyAcknowledgementSheet';
import { Spacing } from '@/src/constants';
import { CenteredHeading } from '@/src/components/shared/CenteredHeading';
import { ONBOARDING_STRINGS as copy } from '@/src/constants/copy/domains/onboardingStrings';
import { CLOUD_ACCOUNT_STRINGS } from '@/src/constants/copy/domains/cloudAccountStrings';
import { PRIVACY_NOTICE_STRINGS } from '@/src/constants/copy/domains/privacyNoticeStrings';
import { Box, Stack } from '@/src/design-system';
import { OnboardingFadePanel } from './OnboardingFadePanel';
import { Keyboard, Platform, StyleSheet } from 'react-native';
import { useState } from 'react';

export function WelcomeScene({
  name,
  onNameChange,
  privacyAcknowledged,
  onAcknowledgePrivacy,
  onPrivacyNotice,
  onStart,
  onRestore,
  onCloudRestore,
}: {
  readonly name: string;
  readonly onNameChange: (name: string) => void;
  readonly privacyAcknowledged: boolean;
  readonly onAcknowledgePrivacy: () => void;
  readonly onPrivacyNotice: () => void;
  readonly onStart: () => void;
  readonly onRestore: () => void;
  readonly onCloudRestore?: () => void;
}) {
  const [pending, setPending] = useState<'start' | 'restore' | 'cloud' | null>(null);
  const [prompt, setPrompt] = useState(false);
  const [nameMissing, setNameMissing] = useState(false);
  const welcome = copy.welcome;
  const trimmed = (name ?? '').trim();

  const run = (action: 'start' | 'restore' | 'cloud') => {
    if ((action === 'start' || action === 'cloud') && !trimmed) {
      setNameMissing(true);
      return;
    }
    Keyboard.dismiss();
    if (!privacyAcknowledged) {
      setPending(action);
      setPrompt(true);
      return;
    }
    if (action === 'start') onStart();
    else if (action === 'cloud') onCloudRestore?.();
    else onRestore();
  };

  const trustActions = (
    <Box testID="onboarding-welcome-trust-actions">
      <Stack gap="xs" align="center" paddingHorizontal="md" paddingTop="sm" paddingBottom="sm">
        <Stack gap="xs" align="center">
          <AppText variant="caption" color="secondary">
            {welcome.restorePrompt}
          </AppText>
          {onCloudRestore && (
            <AppButton
              variant="secondary"
              size="md"
              onPress={() => run('cloud')}
              testID="onboarding-cloud-restore-button"
            >
              {CLOUD_ACCOUNT_STRINGS.setupCloudRestoreTitle}
            </AppButton>
          )}
          <AppButton
            variant="ghost"
            size="md"
            onPress={() => run('restore')}
            testID="onboarding-restore-button"
          >
            {copy.restoreBackup}
          </AppButton>
        </Stack>
        <Stack gap="xs" align="center">
          <AppText variant="caption" color="secondary" align="center">
            {copy.privacyFootnote}
          </AppText>
          <AppButton
            variant="ghost"
            size="sm"
            onPress={onPrivacyNotice}
            accessibilityLabel={PRIVACY_NOTICE_STRINGS.onboardingAction}
            testID="onboarding-privacy-notice-button"
          >
            {PRIVACY_NOTICE_STRINGS.onboardingAction}
          </AppButton>
        </Stack>
      </Stack>
    </Box>
  );

  return (
    <>
      <Box flex={1} testID="onboarding-welcome">
        <KeyboardAwareScrollView
          testID="onboarding-welcome-scroll"
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
          keyboardShouldPersistTaps="handled"
        >
          <Stack flexGrow={1} justify="center" gap="xxxl" paddingVertical="md">
            <OnboardingFadePanel>
              <Stack gap="xxxl" align="center">
                <Stack gap="md" align="center" paddingHorizontal="md">
                  <CenteredHeading
                    variant="hero"
                    eyebrow={welcome.eyebrow}
                    title={welcome.title}
                    subtitle={welcome.subtitle}
                    eyebrowTestID="onboarding-welcome-hero"
                  />
                </Stack>

                <Stack gap="lg" width="100%" paddingHorizontal="md">
                  <AppInput
                    label={welcome.nameLabel}
                    placeholder={welcome.namePlaceholder}
                    value={name ?? ''}
                    maxLength={120}
                    onChangeText={onNameChange}
                    autoCapitalize="words"
                    autoCorrect={false}
                    accessibilityLabel={welcome.nameLabel}
                    error={nameMissing && !trimmed ? welcome.nameRequired : undefined}
                    testID="onboarding-name-input"
                    returnKeyType="done"
                    onSubmitEditing={() => run('start')}
                  />
                  <AppButton
                    variant="primary"
                    size="lg"
                    onPress={() => run('start')}
                    testID="onboarding-start"
                  >
                    {copy.startWithMoney}
                  </AppButton>
                </Stack>
              </Stack>
            </OnboardingFadePanel>

            {trustActions}
          </Stack>
        </KeyboardAwareScrollView>
      </Box>
      <PrivacyAcknowledgementSheet
        visible={prompt}
        onClose={() => {
          setPrompt(false);
          setPending(null);
        }}
        onOpenFullPolicy={() => {
          setPrompt(false);
          setPending(null);
          onPrivacyNotice();
        }}
        onAcknowledge={() => {
          onAcknowledgePrivacy();
          setPrompt(false);
          const action = pending;
          setPending(null);
          if (action === 'start') onStart();
          else if (action === 'restore') onRestore();
          else if (action === 'cloud') onCloudRestore?.();
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  scrollContent: {
    flexGrow: 1,
    paddingTop: Spacing.lg,
    paddingBottom: Spacing.md,
  },
});
