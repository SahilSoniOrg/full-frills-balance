import { AppCard, AppSegmentedControl, AppText, Icon, IconTile } from '@/src/components/core';
import { Spacing } from '@/src/constants/design-tokens';
import { Inline, Stack } from '@/src/design-system';
import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { getPersonRepayablePrompt } from '../personRepayablePolicy';

type Props = {
  flow: 'outflow' | 'inflow';
  personName: string;
  repayable: boolean;
  onChange: (repayable: boolean) => void;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  toggleTestID?: string;
};

export function PersonRepayableChoice({
  flow,
  personName,
  repayable,
  onChange,
  style,
  testID = 'person-repayable-choice',
  toggleTestID = 'person-repayable-toggle',
}: Props) {
  const prompt = getPersonRepayablePrompt({ flow, personName, repayable });
  return (
    <AppCard
      elevation="none"
      radius="lg"
      padding="md"
      background="surface"
      borderColor="borderSubtle"
      style={[styles.card, style]}
      accessibilityLabel="Repayment choice"
      testID={testID}
    >
      <Stack gap="sm">
        <Inline gap="sm" alignItems="center">
          <IconTile icon={Icon.SwapHorizontal} tint={repayable ? 'primary' : 'income'} size="sm" />
          <AppText variant="body" weight="semibold" style={{ flex: 1 }}>
            {prompt.question}
          </AppText>
        </Inline>
        <AppSegmentedControl
          flex
          testID={toggleTestID}
          options={[
            { id: 'yes', label: 'Yes' },
            { id: 'no', label: 'No' },
          ]}
          value={repayable ? 'yes' : 'no'}
          onChange={value => onChange(value === 'yes')}
        />
        <AppText color="secondary" variant="caption">
          {prompt.hint}
        </AppText>
      </Stack>
    </AppCard>
  );
}

const styles = StyleSheet.create({
  card: {
    marginHorizontal: Spacing.lg,
    marginTop: Spacing.sm,
  },
});
