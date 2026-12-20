import { AppText } from '@/src/components/core';
import { HelpList } from '@/src/components/shared/HelpList';
import { AppConfig } from '@/src/constants';
import { Stack } from '@/src/design-system';
import { InfoSheet } from '@/src/components/overlays/InfoSheet';

interface EmergencyFundPopupModalProps {
  visible: boolean;
  onClose: () => void;
  onCreateAccount: () => void;
}

export function EmergencyFundPopupModal({
  visible,
  onClose,
  onCreateAccount,
}: EmergencyFundPopupModalProps) {
  const { emergencyFund: strings } = AppConfig.strings.dashboard.hub;

  return (
    <InfoSheet
      visible={visible}
      title={strings.title}
      onClose={onClose}
      maxHeightPercent={72}
      fixedHeight={false}
      accessibilityCloseLabel={strings.title}
      secondaryAction={{ label: strings.actionClose, onPress: onClose }}
      primaryAction={{ label: strings.actionCreate, variant: 'primary', onPress: onCreateAccount }}
    >
      <Stack gap="md">
        <AppText variant="body">{strings.description}</AppText>
        <AppText variant="body" weight="medium" color="primary">
          {strings.highlight}
        </AppText>
        <AppText variant="subheading" accessibilityRole="header">
          {strings.fixTitle}
        </AppText>
        <HelpList items={[strings.step1, strings.step2, strings.step3]} />
      </Stack>
    </InfoSheet>
  );
}
