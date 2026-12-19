import { AppButton, AppText, ListGroup } from '@/src/components/core';
import { InfoSheet } from '@/src/components/overlays/InfoSheet';
import { useAfterDismiss } from '@/src/components/overlays/useAfterDismiss';
import { DetailRow } from '@/src/components/shared/DetailRow';
import { MoneyText } from '@/src/components/shared/MoneyText';
import { useEffectivePrivacyMode } from '@/src/contexts/PrivacyScope';
import { AppConfig, Opacity, Spacing } from '@/src/constants';
import { Box, Inline, Stack } from '@/src/design-system';
import {
  findSmsHighlightRanges,
  splitSmsByHighlights,
  type SmsHighlightKind,
} from '@/src/services/journal/smsHighlightRanges';
import type { SmsJournalInfoDisplay } from '@/src/services/journal/journalDetailsHelpers';
import { useHourCyclePrefs } from '@/src/hooks/useHourCyclePrefs';
import { formatDate } from '@/src/utils/dateFormatting';
import { useTheme } from '@/src/hooks/use-theme';
import { blendColors } from '@/src/design-system/colorMath';

const colors = {
  amount: 'expense',
  account: 'asset',
  merchant: 'liability',
  reference: 'primary',
  date: 'primary',
} as const;

function SmsMessage({ sms, onDetach }: { sms: SmsJournalInfoDisplay; onDetach?: () => void }) {
  const { theme, getVariantColors } = useTheme();
  const privateMode = useEffectivePrivacyMode();
  const strings = AppConfig.strings.journalDetails;
  const { resolvedHourCycle } = useHourCyclePrefs();
  const body = sms.rawBody ?? '';
  const tintOf = (kind: SmsHighlightKind) =>
    kind === 'amount' ? (sms.amountColor ?? colors.amount) : colors[kind];
  const highlightBackground = (kind: SmsHighlightKind) =>
    blendColors(getVariantColors(tintOf(kind)).main, theme.surfaceSecondary, Opacity.soft);
  const ranges = findSmsHighlightRanges(body, {
    amount: sms.amount,
    accountHint: sms.accountSource,
    merchant: sms.merchant,
    reference: sms.referenceNumber,
  });
  const chunks = splitSmsByHighlights(body, ranges);
  const legendLabels: Record<SmsHighlightKind, string> = {
    amount: strings.amountRead,
    account: strings.accountHint,
    merchant: strings.merchant,
    reference: strings.reference,
    date: strings.date,
  };
  return (
    <Stack gap="md">
      {sms.receivedAt !== undefined ? (
        <AppText variant="caption" color="secondary">
          {strings.received(
            formatDate(sms.receivedAt, { includeTime: true, hourCycle: resolvedHourCycle }),
            sms.autoPosted ? strings.autoPost : strings.linkedManually,
          )}
        </AppText>
      ) : null}
      {body ? (
        <Box padding="md" background="surfaceSecondary" borderRadius="lg">
          <AppText>
            {privateMode
              ? strings.hiddenSms
              : chunks.map(({ text, kind }, index) =>
                  kind ? (
                    <AppText
                      key={index}
                      color={tintOf(kind)}
                      contrastOn={highlightBackground(kind)}
                      weight="semibold"
                      style={{ backgroundColor: highlightBackground(kind) }}
                    >
                      {text}
                    </AppText>
                  ) : (
                    <AppText key={index}>{text}</AppText>
                  ),
                )}
          </AppText>
        </Box>
      ) : null}
      {!privateMode && ranges.length > 0 ? (
        <Inline gap="sm" flexWrap="wrap">
          {[...new Set(ranges.map(range => range.kind))].map(kind => (
            <AppText key={kind} variant="caption" color={tintOf(kind)} contrastOn={theme.surface}>
              {strings.legendMark(legendLabels[kind])}
            </AppText>
          ))}
        </Inline>
      ) : null}
      <ListGroup dividerInset={Spacing.lg}>
        {sms.amount !== undefined ? (
          <DetailRow
            label={strings.amountRead}
            value={
              sms.currencyCode ? (
                <MoneyText amount={sms.amount} currencyCode={sms.currencyCode} variant="body" />
              ) : privateMode ? (
                AppConfig.privacyMask
              ) : (
                String(sms.amount)
              )
            }
          />
        ) : null}
        {[
          { label: strings.accountHint, value: sms.accountSource },
          { label: strings.merchant, value: sms.merchant },
          { label: strings.reference, value: sms.referenceNumber },
        ]
          .filter(field => field.value)
          .map(field => (
            <DetailRow
              key={field.label}
              label={field.label}
              value={privateMode ? AppConfig.privacyMask : field.value}
              selectable={!privateMode}
            />
          ))}
      </ListGroup>
      {onDetach ? (
        <AppButton
          variant="destructive-outline"
          size="sm"
          testID={
            sms.inboxRecordId ? `journal-sms-detach-${sms.inboxRecordId}` : 'journal-sms-detach'
          }
          onPress={onDetach}
          accessibilityLabel={strings.detachSms}
        >
          {strings.detachSms}
        </AppButton>
      ) : null}
    </Stack>
  );
}

function sheetTitle(smsInfo: SmsJournalInfoDisplay[], privateMode: boolean): string {
  const strings = AppConfig.strings.journalDetails;
  const count = smsInfo.length;
  if (count <= 1) {
    const sender = privateMode
      ? AppConfig.privacyMask
      : (smsInfo[0]?.sender ?? strings.unknownSender);
    return strings.smsFrom(sender);
  }
  const senders = [
    ...new Set(smsInfo.map(sms => sms.sender).filter((sender): sender is string => !!sender)),
  ];
  if (senders.length === 1) {
    return strings.smsFromMany(privateMode ? AppConfig.privacyMask : senders[0], count);
  }
  return strings.linkedSmsCount(count);
}

export function JournalSmsSheet({
  visible,
  onClose,
  smsInfo,
  onOpenSmsInbox,
  onDetachSms,
}: {
  visible: boolean;
  onClose: () => void;
  smsInfo: SmsJournalInfoDisplay[];
  onOpenSmsInbox?: () => void;
  onDetachSms?: (inboxRecordId: string) => void;
}) {
  const afterDismiss = useAfterDismiss();
  const privateMode = useEffectivePrivacyMode();
  const strings = AppConfig.strings.journalDetails;
  const detachable = smsInfo.filter(sms => sms.inboxRecordId);
  // One linked message keeps Detach in the sheet footer; several get a Detach on each card.
  const footerDetachId = detachable.length === 1 ? detachable[0]?.inboxRecordId : undefined;
  return (
    <InfoSheet
      visible={visible}
      title={sheetTitle(smsInfo, privateMode)}
      position="bottomSheet"
      accessibilityCloseLabel={strings.closeSms}
      fixedHeight={false}
      onClose={() => {
        afterDismiss.cancel();
        onClose();
      }}
      onDismiss={afterDismiss.onDismiss}
      secondaryAction={
        footerDetachId && onDetachSms
          ? {
              label: strings.detachSms,
              variant: 'destructive-outline',
              testID: 'journal-sms-detach',
              onPress: () => {
                afterDismiss.run(() => onDetachSms(footerDetachId));
                onClose();
              },
            }
          : undefined
      }
      primaryAction={
        onOpenSmsInbox
          ? {
              label: strings.inbox,
              variant: 'primary',
              testID: 'journal-sms-open-inbox',
              onPress: () => {
                afterDismiss.run(onOpenSmsInbox);
                onClose();
              },
            }
          : undefined
      }
    >
      <Stack gap="xl">
        {smsInfo.map((sms, index) => (
          <SmsMessage
            key={sms.inboxRecordId ?? index}
            sms={sms}
            onDetach={
              detachable.length > 1 && sms.inboxRecordId && onDetachSms
                ? () => {
                    afterDismiss.run(() => onDetachSms(sms.inboxRecordId!));
                    onClose();
                  }
                : undefined
            }
          />
        ))}
      </Stack>
    </InfoSheet>
  );
}
