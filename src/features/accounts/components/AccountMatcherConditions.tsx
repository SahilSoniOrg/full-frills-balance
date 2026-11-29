import { AppText, DisclosureToggle } from '@/src/components/core';
import { accountMatcherStrings as copy } from '@/src/constants/copy/domains/accountMatcherStrings';
import type { AccountMatcherDefinitionV1 } from '@/src/types/accountMatcher';
import { Stack } from '@/src/design-system';
import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { SmsPhraseList } from './SelectableSmsText';

export function AccountMatcherConditions({
  definition,
  privateMode,
  matcherId,
}: {
  definition: AccountMatcherDefinitionV1 | null;
  privateMode: boolean;
  matcherId: string;
}) {
  const [expanded, setExpanded] = useState(false);
  if (!definition) return null;
  const body = definition.body;
  const summaryLabel =
    body?.kind === 'fragments'
      ? copy.requiredPhrasesInOrder(body.fragments.length)
      : body
        ? copy.regexCondition
        : copy.anyMessageContent;
  const trailingLabel = expanded ? copy.hideConditions : copy.viewConditions;
  return (
    <Stack gap="sm">
      <AppText variant="bodySmall" weight="medium" testID={`account-matcher-flow-${matcherId}`}>
        {definition.flow === 'incoming'
          ? copy.flowIncomingSummary
          : definition.flow === 'outgoing'
            ? copy.flowOutgoingSummary
            : copy.flowEitherSummary}
      </AppText>
      {body ? (
        <>
          <DisclosureToggle
            label={summaryLabel}
            expanded={expanded}
            onToggle={() => setExpanded(value => !value)}
            accessibilityLabel={trailingLabel}
            testID={`account-matcher-conditions-${matcherId}`}
            showChevron={false}
            style={styles.disclosure}
            labelContent={
              <AppText variant="bodySmall" color="secondary" style={styles.summary}>
                {summaryLabel}
              </AppText>
            }
            meta={trailingLabel}
          />
          {expanded ? (
            body.kind === 'fragments' ? (
              <SmsPhraseList phrases={body.fragments} privateMode={privateMode} />
            ) : (
              <AppText variant="bodySmall">
                {privateMode ? copy.privateMessage : `/${body.pattern}/`}
              </AppText>
            )
          ) : null}
        </>
      ) : (
        <AppText variant="bodySmall" color="secondary">
          {copy.anyMessageContent}
        </AppText>
      )}
    </Stack>
  );
}

const styles = StyleSheet.create({
  disclosure: {
    flexWrap: 'wrap',
  },
  summary: { flexGrow: 1, flexShrink: 1 },
});
