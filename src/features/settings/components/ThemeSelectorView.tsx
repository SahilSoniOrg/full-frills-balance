import { ListRow, Icon, ListGroup } from '@/src/components/core';
import { AppearanceOptionRow } from './AppearanceOptionRow';
import { BorderWidth, getThemeCatalog, Size, ThemeId, ThemeSchemes } from '@/src/constants';
import { Box, Inline, Stack } from '@/src/design-system';

import { useAppStrings } from '@/src/hooks/useCopyTone';

type ThemeSelectorViewProps = {
  themeId: ThemeId;
  setThemeId: (id: ThemeId) => void;
};

export function ThemeSelectorView({ themeId, setThemeId }: ThemeSelectorViewProps) {
  const strings = useAppStrings();
  const themeCatalog = getThemeCatalog();
  const themeCopy = strings.settings.appearance.themes;

  return (
    <ListGroup variant="plain">
      <ListRow
        focusId="appearance"
        icon={Icon.Palette}
        title={strings.settings.appearance.themeTitle}
        subtitle={strings.settings.appearance.themeDesc}
      >
        <ListGroup dividerInset={0}>
          {themeCatalog.map(entry => {
            const copy = themeCopy[entry.id];
            const { light, dark } = ThemeSchemes[entry.id];
            return (
              <AppearanceOptionRow
                key={entry.id}
                selected={themeId === entry.id}
                onSelect={() => setThemeId(entry.id)}
                title={copy.label}
                subtitle={copy.desc}
                leading={
                  <Stack gap="xs">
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
                  </Stack>
                }
              />
            );
          })}
        </ListGroup>
      </ListRow>
    </ListGroup>
  );
}
