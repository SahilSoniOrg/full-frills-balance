import { AppText } from '@/src/components/core';
import { HelpList } from '@/src/components/shared/HelpList';
import { AppConfig } from '@/src/constants';
import { Stack } from '@/src/design-system';
import { InfoSheet } from '@/src/components/overlays/InfoSheet';
import type { JournalEntryScreenMode } from '@/src/features/journal/entry/journalEntryPresentation';

interface JournalEntryModeInfoModalProps {
  visible: boolean;
  mode: JournalEntryScreenMode;
  isActive: boolean;
  canUseMode: boolean;
  onUseMode: (mode: JournalEntryScreenMode) => void;
  onClose: () => void;
}

type JournalEntryModeHelp = {
  title: string;
  exampleTitle: string;
  exampleScenario: string;
  exampleItems: readonly string[];
};

export function JournalEntryModeInfoModal({
  visible,
  mode,
  isActive,
  canUseMode,
  onUseMode,
  onClose,
}: JournalEntryModeInfoModalProps) {
  const modeHelpById = {
    basic: AppConfig.strings.journalEntryModesHelp.guided,
    allocation: AppConfig.strings.journalEntryModesHelp.split,
    expert: AppConfig.strings.advancedModeExplanation,
    batch: AppConfig.strings.journalEntryModesHelp.bulk,
  } satisfies Record<JournalEntryScreenMode, JournalEntryModeHelp>;
  const details = modeHelpById[mode];

  return (
    <InfoSheet
      visible={visible}
      title={details.title}
      onClose={onClose}
      maxHeightPercent={72}
      accessibilityCloseLabel={AppConfig.strings.transactionFlow.closeModeHelpAccessibility}
      primaryAction={{
        label: isActive ? 'Done' : canUseMode ? `Use ${details.title}` : 'Advanced required',
        variant: 'primary',
        disabled: !isActive && !canUseMode,
        onPress: () => {
          if (!isActive && canUseMode) onUseMode(mode);
          onClose();
        },
      }}
    >
      <Stack gap="md">
        <AppText variant="subheading" accessibilityRole="header">
          {details.exampleTitle}
        </AppText>
        <AppText variant="body" color="secondary">
          {details.exampleScenario}
        </AppText>
        <HelpList items={details.exampleItems} />
      </Stack>
    </InfoSheet>
  );
}
