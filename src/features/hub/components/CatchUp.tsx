import { AppButton, AppCard, AppText, ListGroup, ListRow } from '@/src/components/core';
import { useMoneyFormat } from '@/src/components/shared/moneyFormat';
import { CATCH_UP_STRINGS as copy } from '@/src/constants/copy/domains/reviewWorkStrings';
import { useWorkplace } from '@/src/contexts/WorkplaceContext';
import { Stack, Inline } from '@/src/design-system';
import { useObservable } from '@/src/hooks/useObservable';
import type { RequiredWork } from '@/src/hooks/useRequiredWork';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { reconcileAccount } from '@/src/services/accounts/accountReconcileCommands';
import { showErrorAlert } from '@/src/services/feedback/alerts';
import { preferences } from '@/src/services/preferences';
import { booksGapDays } from '@/src/services/simulation/booksFreshness';
import { asAccountId } from '@/src/types/ids';
import { useState } from 'react';

export function CatchUp({ work, startOpen = false }: { work: RequiredWork; startOpen?: boolean }) {
  const { workplaceId } = useWorkplace();
  const [open, setOpen] = useState(startOpen);
  const [saving, setSaving] = useState<string | null>(null);
  const { data: snoozedUntil } = useObservable(
    () => preferences.workplace.observe(workplaceId, 'catchUpSnoozedUntil'),
    [workplaceId],
    undefined,
    { resetKey: workplaceId },
  );
  const money = useMoneyFormat();
  const overdue = work.accounts.filter(account => {
    const age = booksGapDays(account.latestEvidenceAt, work.asOf);
    return age !== null && age >= 7;
  });

  if (!open) {
    if (overdue.length === 0 || (snoozedUntil ?? 0) > work.asOf) return null;
    return (
      <AppButton variant="soft" onPress={() => setOpen(true)}>
        {copy.title}
      </AppButton>
    );
  }

  return (
    <AppCard>
      <Stack gap="md">
        <AppText variant="subheading">{copy.title}</AppText>
        <AppText color="secondary">{copy.intro}</AppText>
        {work.loading || work.error ? null : work.pendingImports > 0 ? (
          <AppButton onPress={AppNavigation.toTransactionInbox}>{copy.imports}</AppButton>
        ) : (
          <>
            <AppText weight="semibold">{copy.accounts}</AppText>
            <ListGroup>
              {work.accounts.map(account => (
                <ListRow
                  key={account.accountId}
                  title={account.accountName}
                  subtitle={
                    account.recordedBalance === undefined || !account.currencyCode
                      ? copy.noBalance
                      : money(account.recordedBalance, account.currencyCode)
                  }
                />
              ))}
            </ListGroup>
            {overdue.map(account => (
              <Stack key={account.accountId} gap="sm">
                <AppText weight="medium">{account.accountName}</AppText>
                <Inline gap="sm">
                  <AppButton
                    size="sm"
                    accessibilityLabel={`${copy.confirm}: ${account.accountName}`}
                    disabled={
                      saving !== null ||
                      work.loading ||
                      !!work.error ||
                      account.recordedBalance === undefined
                    }
                    onPress={() => {
                      setSaving(account.accountId);
                      void reconcileAccount(asAccountId(account.accountId), new Date(), workplaceId)
                        .catch(error => showErrorAlert(error, copy.error))
                        .finally(() => setSaving(null));
                    }}
                  >
                    {copy.confirm}
                  </AppButton>
                  <AppButton
                    size="sm"
                    variant="outline"
                    accessibilityLabel={`${copy.correct}: ${account.accountName}`}
                    onPress={() => AppNavigation.toAccountForm(account.accountId)}
                  >
                    {copy.correct}
                  </AppButton>
                </Inline>
              </Stack>
            ))}
            <AppText variant="caption" color="secondary">
              {copy.adjustment}
            </AppText>
            {overdue.length === 0 && !work.loading && !work.error ? (
              <AppButton onPress={AppNavigation.toDashboard}>{copy.finish}</AppButton>
            ) : null}
          </>
        )}
        <Inline gap="sm">
          <AppButton
            variant="ghost"
            onPress={() => {
              preferences.workplace.update(workplaceId, {
                catchUpSnoozedUntil: Date.now() + 7 * 24 * 60 * 60 * 1000,
              });
              setOpen(false);
            }}
          >
            {copy.snooze}
          </AppButton>
          <AppButton variant="ghost" onPress={() => setOpen(false)}>
            {copy.close}
          </AppButton>
        </Inline>
      </Stack>
    </AppCard>
  );
}
