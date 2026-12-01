import { ListRow, Icon, AppText, ListGroup } from '@/src/components/core';
import { PressScaleTouchable } from '@/src/components/core/PressScaleTouchable';
import {
  BorderWidth,
  getThemeCatalog,
  Opacity,
  Size,
  Spacing,
  ThemeId,
  ThemeSchemes,
} from '@/src/constants';
import { SelectionIndicator } from '@/src/components/shared/SelectionIndicator';
import { Box, Inline, Stack } from '@/src/design-system';
import { useTheme } from '@/src/hooks/use-theme';
import { useAppStrings } from '@/src/hooks/useCopyTone';
import { StyleSheet, View } from 'react-native';
import { withOpacity } from '@/src/design-system/colorMath';

type ThemeSelectorViewProps = {
  themeId: ThemeId;
  setThemeId: (id: ThemeId) => void;
};

export function ThemeSelectorView({ themeId, setThemeId }: ThemeSelectorViewProps) {
  const { theme, onContrast } = useTheme();
  const strings = useAppStrings();
  const themeCatalog = getThemeCatalog();
  const themeCopy = strings.settings.appearance.themes;

  return (
    <ListGroup variant="plain">
      <Stack gap={0}>
        <ListRow
          focusId="appearance"
          icon={Icon.Palette}
          title={strings.settings.appearance.themeTitle}
          subtitle={strings.settings.appearance.themeDesc}
        />
        <Box paddingHorizontal="md" marginTop="md">
          <Inline wrap gap="md">
            {themeCatalog.map(entry => {
              const selected = themeId === entry.id;
              const copy = themeCopy[entry.id];
              const light = ThemeSchemes[entry.id].light;
              const dark = ThemeSchemes[entry.id].dark;

              const bgKey = selected ? 'primaryLight' : 'surface';
              const textColor = onContrast(theme[bgKey]);

              return (
                <PressScaleTouchable
                  haptic="selection"
                  key={entry.id}
                  onPress={() => setThemeId(entry.id)}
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
                      {[
                        { key: 'light', palette: light },
                        { key: 'dark', palette: dark },
                      ].map(({ key, palette }) => (
                        <Inline
                          key={`${entry.id}-${key}`}
                          testID={`theme-preview-${entry.id}-${key}`}
                          gap="xs"
                          padding="xs"
                          borderRadius="full"
                          borderWidth={BorderWidth.thin}
                          alignItems="center"
                          style={{
                            backgroundColor: palette.background,
                            borderColor: palette.border,
                          }}
                        >
                          <Box
                            width={Size.xxs}
                            height={Size.xxs}
                            borderRadius="full"
                            borderWidth={BorderWidth.thin}
                            style={{
                              backgroundColor: palette.surface,
                              borderColor: palette.border,
                            }}
                          />
                          <Box
                            width={Size.xxs}
                            height={Size.xxs}
                            borderRadius="full"
                            style={{ backgroundColor: palette.primary }}
                          />
                        </Inline>
                      ))}
                    </Inline>

                    <Box paddingRight="xl">
                      <AppText
                        variant="body"
                        weight="semibold"
                        numberOfLines={1}
                        style={{ color: textColor }}
                      >
                        {copy.label}
                      </AppText>
                      <AppText
                        variant="caption"
                        numberOfLines={1}
                        style={{ color: withOpacity(textColor, Opacity.heavy) }}
                      >
                        {copy.desc}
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
