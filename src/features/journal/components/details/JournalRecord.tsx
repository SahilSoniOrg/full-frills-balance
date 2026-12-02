import { setStringAsync } from 'expo-clipboard';
import { AppText, PressScaleTouchable } from '@/src/components/core';
import { AppConfig, JOURNAL_DETAILS_LIMITS } from '@/src/constants';
import { Box } from '@/src/design-system';
import { toast } from '@/src/services/feedback/alerts';

export function JournalRecord({ journalId }: { journalId: string }) {
  const { journalNumberLength, journalNumberGroupLength } = JOURNAL_DETAILS_LIMITS;
  const short = journalId.slice(0, journalNumberLength).toUpperCase();
  const label =
    short.length > journalNumberGroupLength
      ? `${short.slice(0, journalNumberGroupLength)}·${short.slice(journalNumberGroupLength)}`
      : short;
  const strings = AppConfig.strings.journalDetails;
  const copyId = async () => {
    try {
      await setStringAsync(journalId);
      toast.success(strings.copied);
    } catch {
      toast.error(strings.copyFailed);
    }
  };
  return (
    <Box alignItems="center" paddingVertical="sm">
      <PressScaleTouchable
        pressScale="subtle"
        testID="journal-record-copy"
        accessibilityRole="button"
        accessibilityLabel={`${strings.journalNumber} ${label}`}
        onPress={copyId}
        onLongPress={copyId}
      >
        <AppText variant="caption" color="tertiary" align="center" selectable>
          {strings.journalNumber} {label}
        </AppText>
      </PressScaleTouchable>
    </Box>
  );
}
