import { AppButton, ListGroup, ListRow } from '@/src/components/core';
import { SectionLabel } from '@/src/components/shared/SectionLabel';
import { SETUP_SUGGESTION_STRINGS as copy } from '@/src/constants/copy/domains/reviewWorkStrings';
import { useWorkplace } from '@/src/contexts/WorkplaceContext';
import { budgetReadService } from '@/src/services/budget/budgetReadService';
import { plannedPaymentReadService } from '@/src/services/planned-payment/plannedPaymentReadService';
import { Box } from '@/src/design-system';
import { useObservable } from '@/src/hooks/useObservable';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { preferences } from '@/src/services/preferences';
import { observeWorkplaceAccounts } from '@/src/services/reactive/reactiveWorkplaceObserves';
import { AccountType } from '@/src/types/enums';
import { useEffect } from 'react';
import { combineLatest } from 'rxjs';
import { map } from 'rxjs/operators';

export function DeferredSetupSuggestions() {
  const { workplaceId } = useWorkplace();
  const { data } = useObservable(
    () =>
      combineLatest([
        preferences.workplace.observe(workplaceId, 'deferredSetupSections'),
        observeWorkplaceAccounts(workplaceId),
        plannedPaymentReadService.observeActive(workplaceId),
        budgetReadService.observeAllActive(workplaceId),
      ]).pipe(
        map(([sections, accounts, plans, budgets]) => {
          const types = new Map(accounts.map(account => [account.id, account.accountType]));
          const fulfilled = {
            accounts: accounts.some(
              account =>
                account.accountType === AccountType.ASSET ||
                account.accountType === AccountType.LIABILITY,
            ),
            income: plans.some(plan => types.get(plan.fromAccountId) === AccountType.INCOME),
            commitment: plans.some(plan => types.get(plan.toAccountId) === AccountType.EXPENSE),
            budget: budgets.length > 0,
          };
          return { sections: sections ?? [], fulfilled };
        }),
      ),
    [workplaceId],
    null,
    { resetKey: workplaceId, keepPreviousData: false },
  );

  useEffect(() => {
    if (!data) return;
    const current = preferences.workplace.getSnapshot(workplaceId).deferredSetupSections;
    if (!current) return;
    const remaining = current.filter(section => !data.fulfilled[section]);
    if (remaining.length !== current.length)
      preferences.workplace.update(workplaceId, { deferredSetupSections: remaining });
  }, [data, workplaceId]);

  const sections = data?.sections.filter(section => !data.fulfilled[section]) ?? [];
  if (sections.length === 0) return null;
  const open = {
    accounts: () => AppNavigation.toAccountCreation('ASSET'),
    income: () => AppNavigation.toPlannedPaymentForm(),
    commitment: () => AppNavigation.toPlannedPaymentForm(),
    budget: () => AppNavigation.toBudgetForm(),
  };
  return (
    <Box marginBottom="md">
      <SectionLabel label={copy.title} marginTop="none" />
      <ListGroup>
        {sections.map(section => (
          <ListRow
            key={section}
            title={copy[section]}
            onPress={open[section]}
            trailing={
              <AppButton
                size="sm"
                variant="ghost"
                accessibilityLabel={`${copy.dismiss}: ${copy[section]}`}
                onPress={() => {
                  const current =
                    preferences.workplace.getSnapshot(workplaceId).deferredSetupSections ?? [];
                  preferences.workplace.update(workplaceId, {
                    deferredSetupSections: current.filter(item => item !== section),
                  });
                }}
              >
                {copy.dismiss}
              </AppButton>
            }
          />
        ))}
      </ListGroup>
    </Box>
  );
}
