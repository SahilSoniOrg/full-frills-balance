import { ListRow, AppText, ListGroup } from '@/src/components/core';
import { PressScaleTouchable } from '@/src/components/core/PressScaleTouchable';
import { FontId, FontIds, FontSchemes } from '@/src/constants';
import { SelectionIndicator } from '@/src/components/shared/SelectionIndicator';
import { Box, Stack } from '@/src/design-system';
import { useTheme } from '@/src/hooks/use-theme';
import { useAppStrings } from '@/src/hooks/useCopyTone';
import { logger } from '@/src/services/observability/logger';
import { ensureAllFontSetsLoaded, isFontSetLoaded } from '@/src/services/fonts/loadFontSet';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

type FontSelectorProps = {
  fontId: FontId;
  setFontId: (id: FontId) => void;
};

export function FontSelectorView({ fontId, setFontId }: FontSelectorProps) {
  const { theme, fonts } = useTheme();
  const strings = useAppStrings();
  const fontOptions = [
    {
      id: FontIds.DEEP_SPACE,
      label: strings.settings.appearance.serifSans.label,
      desc: strings.settings.appearance.serifSans.desc,
    },
    {
      id: FontIds.IVY,
      label: strings.settings.appearance.modernGeometric.label,
      desc: strings.settings.appearance.modernGeometric.desc,
    },
    {
      id: FontIds.EDITORIAL,
      label: strings.settings.appearance.classicSerif.label,
      desc: strings.settings.appearance.classicSerif.desc,
    },
  ] as const;
  const [previewsReady, setPreviewsReady] = useState(() =>
    fontOptions.every(option => isFontSetLoaded(option.id)),
  );

  useEffect(() => {
    let active = true;
    void ensureAllFontSetsLoaded()
      .then(() => {
        if (active) setPreviewsReady(true);
      })
      .catch(error => {
        logger.error('[Fonts] Failed to preload settings font schemes', error);
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <ListGroup variant="plain">
      <Stack gap={0}>
        <ListRow
          focusId="typography"
          leading={
            <AppText variant="body" weight="bold" style={{ color: theme.primary }}>
              Aa
            </AppText>
          }
          title={strings.settings.appearance.typographyTitle}
          subtitle={strings.settings.appearance.typographyDesc}
        />
        <Box paddingHorizontal="md" marginTop="md">
          <View
            style={[styles.list, { borderColor: theme.border, backgroundColor: theme.surface }]}
          >
            {fontOptions.map((option, index) => {
              const selected = fontId === option.id;
              const font = FontSchemes[option.id];

              return (
                <PressScaleTouchable
                  pressScale="subtle"
                  haptic="selection"
                  key={option.id}
                  onPress={() => setFontId(option.id)}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  style={[
                    styles.row,
                    index < fontOptions.length - 1 && {
                      borderBottomColor: theme.border,
                      borderBottomWidth: 1,
                    },
                  ]}
                >
                  <View style={[styles.preview, { backgroundColor: theme.surfaceSecondary }]}>
                    <AppText
                      variant="heading"
                      style={{
                        fontFamily: previewsReady ? font.heading : fonts.heading,
                        color: selected ? theme.primary : theme.text,
                      }}
                    >
                      Aa
                    </AppText>
                    <AppText
                      variant="caption"
                      tabular
                      color="secondary"
                      style={{
                        fontFamily: previewsReady
                          ? (font.numeric ?? font).semibold
                          : (fonts.numeric ?? fonts).semibold,
                      }}
                    >
                      1,234
                    </AppText>
                  </View>

                  <View style={styles.copy}>
                    <AppText
                      variant="body"
                      weight="semibold"
                      style={{ fontFamily: previewsReady ? font.semibold : fonts.semibold }}
                    >
                      {option.label}
                    </AppText>
                    <AppText
                      variant="caption"
                      color="secondary"
                      style={{ fontFamily: previewsReady ? font.regular : fonts.regular }}
                    >
                      {option.desc}
                    </AppText>
                  </View>

                  <SelectionIndicator selected={selected} size={22} />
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
    borderWidth: 1,
    borderRadius: 14,
    overflow: 'hidden',
  },
  row: {
    minHeight: 72,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 12,
  },
  preview: {
    width: 56,
    minHeight: 56,
    paddingVertical: 6,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  copy: {
    flex: 1,
  },
});
