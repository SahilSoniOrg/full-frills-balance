import { AppText, DisclosureToggle } from '@/src/components/core';
import { Size, Spacing } from '@/src/constants';
import { Stack } from '@/src/design-system';
import { StyleSheet } from 'react-native';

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
  return (
    <DisclosureToggle
      label={title}
      expanded={isExpanded}
      onToggle={onToggle}
      style={styles.row}
      chevronSize={Size.sm}
      labelContent={
        <Stack gap="none" flex={1} style={styles.textContainer}>
          <AppText variant="body" weight="medium">
            {title}
          </AppText>
          <AppText variant="caption" color="secondary">
            {detail}
          </AppText>
        </Stack>
      }
      amount={
        <AppText variant="subheading" color={amountColor} tabular>
          {amountText}
        </AppText>
      }
    />
  );
};

const styles = StyleSheet.create({
  row: {
    padding: Spacing.lg,
  },
  textContainer: {
    flex: 1,
    minWidth: 0,
  },
});
