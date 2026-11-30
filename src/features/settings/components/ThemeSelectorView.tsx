import { ListRow, Icon, AppText, ListGroup } from '@/src/components/core';
import { PressScaleTouchable } from '@/src/components/core/PressScaleTouchable';
import {
  AppConfig,
  BorderWidth,
  Opacity,
  Size,
  Spacing,
  ThemeId,
  ThemeIds,
  ThemeSchemes,
} from '@/src/constants';
import { SelectionIndicator } from '@/src/components/shared/SelectionIndicator';
import { Box, Inline, Stack } from '@/src/design-system';
import { useTheme } from '@/src/hooks/use-theme';
import { StyleSheet, View } from 'react-native';
import { withOpacity } from '@/src/design-system/colorMath';

type ThemeSelectorViewProps = {
  themeId: ThemeId;
  setThemeId: (id: ThemeId) => void;
};

const THEME_OPTIONS = [
  {
    id: ThemeIds.DEEP_SPACE,
    label: AppConfig.strings.settings.appearance.deepSpace.label,
    desc: AppConfig.strings.settings.appearance.deepSpace.desc,
  },
  {
    id: ThemeIds.GOLD_OBSIDIAN,
    label: AppConfig.strings.settings.appearance.goldObsidian.label,
    desc: AppConfig.strings.settings.appearance.goldObsidian.desc,
  },
  {
    id: ThemeIds.IVY,
    label: AppConfig.strings.settings.appearance.ivy.label,
    desc: AppConfig.strings.settings.appearance.ivy.desc,
  },
  {
    id: ThemeIds.EDITORIAL,
    label: AppConfig.strings.settings.appearance.editorial.label,
    desc: AppConfig.strings.settings.appearance.editorial.desc,
  },
] as const;

export function ThemeSelectorView({ themeId, setThemeId }: ThemeSelectorViewProps) {
  const { theme, onContrast } = useTheme();

  return (
    <ListGroup variant="plain">
      <Stack gap={0}>
        <ListRow
          focusId="appearance"
          icon={Icon.Palette}
          title={AppConfig.strings.settings.appearance.themeTitle}
          subtitle={AppConfig.strings.settings.appearance.themeDesc}
        />
        <Box paddingHorizontal="md" marginTop="md">
          <Inline wrap gap="md">
            {THEME_OPTIONS.map(option => {
              const selected = themeId === option.id;
              const light = ThemeSchemes[option.id].light;
              const dark = ThemeSchemes[option.id].dark;

              const bgKey = selected ? 'primaryLight' : 'surface';
              const textColor = onContrast(theme[bgKey]);

              return (
                <PressScaleTouchable
                  haptic="selection"
                  key={option.id}
                  onPress={() => setThemeId(option.id)}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  style={styles.tile}
                >
                  <Box
                    flex={1}
                    padding="md"
                    borderRadius="lg"
                    borderWidth={BorderWidth.thin}
                    background={bgKey}
                    borderColor={selected ? 'primary' : 'border'}
                    justifyContent="space-between"
                  >
                    <Inline gap="sm" marginBottom="md">
                      {[dark.background, dark.surface, dark.primary, light.background].map(
                        (color, index) => (
                          <Box
                            key={`${option.id}-${index}`}
                            width={Size.sm}
                            height={Size.sm}
                            borderRadius="full"
                            borderWidth={BorderWidth.thin}
                            borderColor="border"
                            style={{ backgroundColor: color }}
                          />
                        ),
                      )}
                    </Inline>

                    <Box paddingRight="xl">
                      <AppText
                        variant="body"
                        weight="semibold"
                        numberOfLines={1}
                        style={{ color: textColor }}
                      >
                        {option.label}
                      </AppText>
                      <AppText
                        variant="caption"
                        numberOfLines={1}
                        style={{ color: withOpacity(textColor, Opacity.heavy) }}
                      >
                        {option.desc}
                      </AppText>
                    </Box>

                    <View style={styles.check}>
                      <SelectionIndicator selected={selected} size={Size.md} />
                    </View>
                  </Box>
                </PressScaleTouchable>
              );
            })}
          </Inline>
        </Box>
      </Stack>
    </ListGroup>
  );
}

const styles = StyleSheet.create({
  tile: {
    width: '48%',
    minHeight: 118,
  },
  check: {
    position: 'absolute',
    right: Spacing.md,
    bottom: Spacing.md,
  },
});
