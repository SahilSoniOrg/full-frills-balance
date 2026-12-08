import { workplaceService } from '@/src/services/WorkplaceService';
import { AppConfig } from '@/src/constants/app-config';
import { useWorkplace } from '@/src/contexts/WorkplaceContext';
import { notifySettingsPatchFailure } from '@/src/utils/notifySettingsPatchFailure';
import { preferences } from '@/src/services/preferences';
import {
  loadAccountMatcherPageData,
  observeAccountMatcherEvidenceChanges,
  type AccountMatcherPageData,
} from '@/src/services/accounts/accountMatcherEvidenceQueries';
import { evaluateAccountMatcherMatches } from '@/src/services/accounts/accountMatcherMatchQueries';
import { projectAccountMatcherDiscovery } from '@/src/services/accounts/accountMatcherDiscoveryQueries';
import { unionSuppressions } from '@/src/types/syncedWorkplacePreferences';
import type { AccountMatcherSnapshot } from '@/src/types/accountMatcher';
import type { AccountId } from '@/src/types/ids';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { AccountMatcherManagementViewModel } from './details/types';

const EMPTY_DISCOVERY: Pick<
  AccountMatcherManagementViewModel,
  'proposals' | 'suppressedProposals'
> = { proposals: [], suppressedProposals: [] };
const EMPTY_MATCHES = new Map();

/** One read and one invalidation owner for matcher management evidence and projections. */
export function useAccountMatcherManagementViewModel(
  accountId: AccountId,
  storedMatchers: readonly AccountMatcherSnapshot[],
  matcherVersion: number,
): AccountMatcherManagementViewModel {
  const { workplaceId } = useWorkplace();
  const [revision, setRevision] = useState(0);
  const [suppressionVersion, setSuppressionVersion] = useState(0);
  const identity = `${workplaceId}:${accountId}`;
  const loadKey = `${identity}:${revision}`;
  const [loaded, setLoaded] = useState<{
    key: string;
    data: AccountMatcherPageData | null;
    error: string | null;
  } | null>(null);

  const data = loaded?.key === loadKey ? loaded.data : null;
  const journalIdsKey = (data?.journalIds ?? []).join(',');

  useEffect(() => {
    const subscription = observeAccountMatcherEvidenceChanges(
      workplaceId,
      data?.journalIds ?? [],
    ).subscribe(() => setRevision(value => value + 1));
    return () => subscription.unsubscribe();
    // Journal IDs are the subscription key; the loaded object changes on every refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [journalIdsKey, workplaceId]);

  useEffect(() => {
    const subscription = preferences.workplace
      .observe(workplaceId, 'accountMatcherSuppressions')
      .subscribe(() => setSuppressionVersion(value => value + 1));
    return () => subscription.unsubscribe();
  }, [workplaceId]);

  useEffect(() => {
    let active = true;
    loadAccountMatcherPageData(workplaceId, accountId)
      .then(next => {
        if (active) setLoaded({ key: loadKey, data: next, error: null });
      })
      .catch(() => {
        if (active) setLoaded({ key: loadKey, data: null, error: 'load' });
      });
    return () => {
      active = false;
    };
  }, [accountId, loadKey, workplaceId]);

  const discovery = useMemo(() => {
    void suppressionVersion;
    return data ? projectAccountMatcherDiscovery(workplaceId, accountId, data) : EMPTY_DISCOVERY;
  }, [accountId, data, suppressionVersion, workplaceId]);
  const matches = useMemo(() => {
    void matcherVersion;
    return data ? evaluateAccountMatcherMatches(data, accountId, storedMatchers) : EMPTY_MATCHES;
  }, [accountId, data, matcherVersion, storedMatchers]);

  const refresh = useCallback(() => {
    setRevision(value => value + 1);
    setSuppressionVersion(value => value + 1);
  }, []);
  const dismiss = useCallback(
    (conditionsKey: string) => {
      void workplaceService
        .patchSettings(workplaceId, current => ({
          accountMatcherSuppressions: unionSuppressions([
            ...(current.accountMatcherSuppressions ?? []),
            { accountId, conditionsKey, reason: 'dismissed' },
          ]),
        }))
        .then(() => setSuppressionVersion(value => value + 1))
        .catch(() => {
          notifySettingsPatchFailure(
            AppConfig.strings.audit.entityLabels.workplace_settings.toLowerCase(),
          );
        });
    },
    [accountId, workplaceId],
  );
  const restore = useCallback(
    (conditionsKey: string) => {
      void workplaceService
        .patchSettings(workplaceId, current => {
          const suppressions = current.accountMatcherSuppressions ?? [];
          const next = suppressions.filter(
            item => item.accountId !== accountId || item.conditionsKey !== conditionsKey,
          );
          return next.length !== suppressions.length ? { accountMatcherSuppressions: next } : null;
        })
        .then(() => setSuppressionVersion(value => value + 1))
        .catch(() => {
          notifySettingsPatchFailure(
            AppConfig.strings.audit.entityLabels.workplace_settings.toLowerCase(),
          );
        });
    },
    [accountId, workplaceId],
  );

  const isLoading = loaded?.key !== loadKey;
  return {
    ...discovery,
    byMatcherId: matches,
    inspectedCount: data?.inspectedCount ?? 0,
    inspectedDates: data?.inspectedDates ?? null,
    recognitions: data?.recentRecognitions ?? [],
    isLoading,
    error: loaded?.key === loadKey ? loaded.error : null,
    refresh,
    dismiss,
    restore,
  };
}
