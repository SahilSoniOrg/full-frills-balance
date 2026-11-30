import { useOptionalWorkplace } from '@/src/contexts/WorkplaceContext';
import { buildPersonAccountDisplayLabels } from '@/src/presentation/mappers/personAccountDisplayLabels';
import { accountQueries } from '@/src/services/accounts/accountQueries';
import { peopleReadService } from '@/src/services/people';
import { useMemo } from 'react';
import { combineLatest, map, of } from 'rxjs';
import { useObservable } from './useObservable';

export function usePersonAccountDisplayLabels() {
  const workplace = useOptionalWorkplace();
  const workplaceId = workplace?.workplaceId;
  const currency = workplace?.defaultCurrencyCode ?? '';
  const { data } = useObservable(
    () =>
      workplaceId
        ? combineLatest([
            accountQueries.observeAll(workplaceId),
            peopleReadService.observePersonPickerGroups(workplaceId),
          ]).pipe(map(([accounts, people]) => ({ accounts, people })))
        : of({ accounts: [], people: [] }),
    [workplaceId],
    { accounts: [], people: [] },
    { resetKey: workplaceId },
  );
  return useMemo(
    () => buildPersonAccountDisplayLabels(data.accounts, data.people, currency),
    [data, currency],
  );
}
