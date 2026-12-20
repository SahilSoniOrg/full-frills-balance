import { ListRow, AppText, ListGroup } from '@/src/components/core';
import { AppearanceOptionRow } from './AppearanceOptionRow';
import { FontId, FontIds, FontSchemes, Size } from '@/src/constants';
import { Box } from '@/src/design-system';
import { useTheme } from '@/src/hooks/use-theme';
import { useAppStrings } from '@/src/hooks/useCopyTone';
import { logger } from '@/src/services/observability/logger';
import { ensureAllFontSetsLoaded, isFontSetLoaded } from '@/src/services/fonts/loadFontSet';
import { useEffect, useState } from 'react';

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
      <ListRow
        focusId="typography"
        leading={
          <AppText variant="body" weight="bold" style={{ color: theme.primary }}>
            Aa
          </AppText>
        }
        title={strings.settings.appearance.typographyTitle}
        subtitle={strings.settings.appearance.typographyDesc}
      >
        <ListGroup dividerInset={0}>
          {fontOptions.map(option => {
            const font = previewsReady ? FontSchemes[option.id] : fonts;
            return (
              <AppearanceOptionRow
                key={option.id}
                selected={fontId === option.id}
                onSelect={() => setFontId(option.id)}
                accessibilityLabel={`${option.label}, ${option.desc}`}
                leading={
                  <Box
                    minWidth={Size.buttonLg}
                    padding="xs"
                    background="surfaceSecondary"
                    borderRadius="md"
                    alignItems="center"
                  >
                    <AppText variant="heading" style={{ fontFamily: font.heading }}>
                      Aa
                    </AppText>
                    <AppText
                      variant="caption"
                      tabular
                      color="secondary"
                      style={{ fontFamily: (font.numeric ?? font).semibold }}
                    >
                      1,234
                    </AppText>
                  </Box>
                }
                title={
                  <AppText variant="body" weight="semibold" style={{ fontFamily: font.semibold }}>
                    {option.label}
                  </AppText>
                }
                subtitle={
                  <AppText variant="caption" color="secondary" style={{ fontFamily: font.regular }}>
                    {option.desc}
                  </AppText>
                }
              />
            );
          })}
        </ListGroup>
      </ListRow>
    </ListGroup>
  );
}
