import { AppText, Badge, Icon, ListGroup, ListRow } from '@/src/components/core';
import { AppearanceOptionRow } from './AppearanceOptionRow';
import { COPY_TONE_ORDER, DEFAULT_COPY_TONE_ID, type CopyToneId } from '@/src/constants';
import { Inline, Stack } from '@/src/design-system';

import { useAppStrings } from '@/src/hooks/useCopyTone';

type WordingSelectorViewProps = {
  copyTone: CopyToneId;
  setCopyTone: (tone: CopyToneId) => void;
};

export function WordingSelectorView({ copyTone, setCopyTone }: WordingSelectorViewProps) {
  const strings = useAppStrings();
  const wordingCopy = strings.settings.appearance.wording;

  return (
    <ListGroup variant="plain">
      <ListRow
        focusId="wording"
        icon={Icon.MessageSquare}
        title={wordingCopy.title}
        subtitle={wordingCopy.desc}
      >
        <ListGroup dividerInset={0}>
          {COPY_TONE_ORDER.map(toneId => {
            const option = wordingCopy.options[toneId];
            const recommended = toneId === DEFAULT_COPY_TONE_ID;
            return (
              <AppearanceOptionRow
                key={toneId}
                selected={copyTone === toneId}
                onSelect={() => setCopyTone(toneId)}
                testID={`settings-wording-${toneId}`}
                title={
                  <Inline wrap gap="sm" alignItems="center">
                    <AppText variant="body" weight="semibold">
                      {option.label}
                    </AppText>
                    {recommended && (
                      <Badge variant="primary" size="sm">
                        {wordingCopy.recommended}
                      </Badge>
                    )}
                  </Inline>
                }
                subtitle={
                  <Stack gap="xs">
                    <AppText variant="caption" color="secondary">
                      {option.desc}
                    </AppText>
                    <AppText variant="bodySmall">{`“${option.sample}”`}</AppText>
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
