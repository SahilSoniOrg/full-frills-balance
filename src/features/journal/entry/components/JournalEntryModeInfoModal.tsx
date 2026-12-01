import { AppIcon, AppText, Icon } from '@/src/components/core';
import { InfoSheet } from '@/src/components/overlays/InfoSheet';
import { AppConfig, Opacity, Shape, Size, Spacing, Typography } from '@/src/constants';
import type { JournalEntryScreenMode } from '@/src/features/journal/entry/journalEntryPresentation';
import { useTheme } from '@/src/hooks/use-theme';
import { StyleSheet, View } from 'react-native';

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
  const { theme } = useTheme();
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
      <View style={styles.section}>
        <AppText variant="heading" style={styles.sectionTitle}>
          {details.exampleTitle}
        </AppText>
        <AppText variant="body" style={styles.scenario}>
          {details.exampleScenario}
        </AppText>

        <View style={[styles.exampleBox, { borderColor: theme.border }]}>
          {details.exampleItems.map((item, index) => (
            <View key={index} style={styles.exampleItem}>
              <AppIcon name={Icon.ChevronRight} size={Size.iconXs} color={theme.primary} />
              <AppText variant="caption" weight="medium" style={styles.exampleItemText}>
                {item}
              </AppText>
            </View>
          ))}
        </View>
      </View>
    </InfoSheet>
  );
}

const styles = StyleSheet.create({
  section: {
    gap: Spacing.sm,
  },
  sectionTitle: {
    fontSize: Typography.sizes.base,
  },
  scenario: {
    opacity: Opacity.soft,
  },
  exampleBox: {
    borderWidth: 1,
    borderRadius: Shape.radius.md,
    padding: Spacing.md,
    gap: Spacing.xs,
    marginTop: Spacing.xs,
  },
  exampleItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
  },
  exampleItemText: {
    flex: 1,
  },
});
