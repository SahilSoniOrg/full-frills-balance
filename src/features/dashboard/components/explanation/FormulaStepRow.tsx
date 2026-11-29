import { DisclosureChevron } from '@/src/components/core/DisclosureChevron';
import { AppText, PressScaleTouchable } from '@/src/components/core';
import { Size, Spacing } from '@/src/constants';
import { useTheme } from '@/src/hooks/use-theme';
import { StyleSheet, View } from 'react-native';

interface FormulaStepRowProps {
  title: string;
  detail: string;
  amountText: string;
  amountColor?: 'primary' | 'warning' | 'error';
  isExpanded: boolean;
  onToggle: () => void;
}

export const FormulaStepRow = ({
  title,
  detail,
  amountText,
  amountColor = 'primary',
  isExpanded,
  onToggle,
}: FormulaStepRowProps) => {
  const { theme } = useTheme();

  return (
    <PressScaleTouchable
      pressScale="subtle"
      onPress={onToggle}
      accessibilityRole="button"
      accessibilityState={{ expanded: isExpanded }}
    >
      <View style={styles.container}>
        <View style={styles.textContainer}>
          <AppText variant="body" weight="medium">
            {title}
          </AppText>
          <AppText variant="caption" color="secondary">
            {detail}
          </AppText>
        </View>
        <AppText variant="subheading" color={amountColor} tabular>
          {amountText}
        </AppText>
        <DisclosureChevron expanded={isExpanded} size={Size.sm} color={theme.textSecondary} />
      </View>
    </PressScaleTouchable>
  );
};

const styles = StyleSheet.create({
  container: {
    padding: Spacing.lg,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  textContainer: {
    flex: 1,
  },
});
