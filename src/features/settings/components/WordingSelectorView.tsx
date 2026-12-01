import { AppText, Icon, ListGroup, ListRow } from '@/src/components/core';
import { PressScaleTouchable } from '@/src/components/core/PressScaleTouchable';
import { SelectionIndicator } from '@/src/components/shared/SelectionIndicator';
import {
  BorderWidth,
  COPY_TONE_ORDER,
  DEFAULT_COPY_TONE_ID,
  Size,
  Spacing,
  type CopyToneId,
} from '@/src/constants';
import { Box, Inline, Stack } from '@/src/design-system';
import { useTheme } from '@/src/hooks/use-theme';
import { useAppStrings } from '@/src/hooks/useCopyTone';
import { StyleSheet, View } from 'react-native';

type WordingSelectorViewProps = {
  copyTone: CopyToneId;
  setCopyTone: (tone: CopyToneId) => void;
};

export function WordingSelectorView({ copyTone, setCopyTone }: WordingSelectorViewProps) {
  const { theme } = useTheme();
  const strings = useAppStrings();
  const wordingCopy = strings.settings.appearance.wording;

  return (
    <ListGroup variant="plain">
      <Stack gap={0}>
        <ListRow
          focusId="wording"
          icon={Icon.MessageSquare}
          title={wordingCopy.title}
          subtitle={wordingCopy.desc}
        />
        <Box paddingHorizontal="md" marginTop="md">
          <View
            style={[styles.list, { borderColor: theme.border, backgroundColor: theme.surface }]}
          >
            {COPY_TONE_ORDER.map((toneId, index) => {
              const selected = copyTone === toneId;
              const option = wordingCopy.options[toneId];
              const isRecommended = toneId === DEFAULT_COPY_TONE_ID;

              return (
                <PressScaleTouchable
                  key={toneId}
                  pressScale="subtle"
                  haptic="selection"
                  testID={`settings-wording-${toneId}`}
                  onPress={() => setCopyTone(toneId)}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  style={[
                    styles.row,
                    index < COPY_TONE_ORDER.length - 1 && {
                      borderBottomColor: theme.border,
                      borderBottomWidth: BorderWidth.thin,
                    },
                  ]}
                >
                  <View style={styles.copy}>
                    <Inline gap="sm" alignItems="center">
                      <AppText
                        variant="body"
                        weight="semibold"
                        style={{ color: selected ? theme.primary : theme.text }}
                      >
                        {option.label}
                      </AppText>
                      {isRecommended && (
                        <View
                          style={[
                            styles.badge,
                            { backgroundColor: theme.primaryLight, borderColor: theme.primary },
                          ]}
                        >
                          <AppText
                            variant="caption"
                            weight="semibold"
                            style={{ color: theme.primary }}
                          >
                            {wordingCopy.recommended}
                          </AppText>
                        </View>
                      )}
                    </Inline>
                    <AppText variant="caption" color="secondary" style={styles.desc}>
                      {option.desc}
                    </AppText>
                    <View
                      style={[
                        styles.sampleBox,
                        { backgroundColor: theme.surfaceSecondary, borderColor: theme.border },
                      ]}
                    >
                      <AppText variant="caption" color="secondary">
                        {`“${option.sample}”`}
                      </AppText>
                    </View>
                  </View>

                  <SelectionIndicator selected={selected} size={Size.md} />
                </PressScaleTouchable>
              );
            })}
          </View>
        </Box>
      </Stack>
    </ListGroup>
  );
}

const styles = StyleSheet.create({
  list: {
    borderWidth: BorderWidth.thin,
    borderRadius: 14,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.md,
    gap: Spacing.md,
  },
  copy: {
    flex: 1,
  },
  badge: {
    paddingHorizontal: Spacing.sm,
    paddingVertical: 2,
    borderRadius: Spacing.full,
    borderWidth: BorderWidth.thin,
  },
  desc: {
    marginTop: 2,
  },
  sampleBox: {
    marginTop: Spacing.sm,
    paddingHorizontal: Spacing.sm,
    paddingVertical: Spacing.xs,
    borderRadius: Spacing.sm,
    borderWidth: BorderWidth.thin,
  },
});
