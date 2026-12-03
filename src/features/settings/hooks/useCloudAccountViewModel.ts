import { useCallback, useEffect, useState } from 'react';
import { CLOUD_ACCOUNT_STRINGS } from '@/src/constants/copy/domains/cloudAccountStrings';
import type { Session } from '@supabase/supabase-js';
import {
  cloudAuthService,
  isSupabaseConfigured,
  SyncAccessDeniedError,
  SyncAuthRequiredError,
  SyncContractVersionUnsupportedError,
  SyncDeviceNotEnrolledError,
  SyncNotConfiguredError,
  type DeviceEnrollment,
  type OwnedWorkplace,
} from '@/src/services/sync';

function formatCloudAccountError(cause: unknown): string {
  if (cause instanceof SyncNotConfiguredError) return CLOUD_ACCOUNT_STRINGS.notConfigured;
  if (cause instanceof SyncAuthRequiredError) return CLOUD_ACCOUNT_STRINGS.authRequiredError;
  if (cause instanceof SyncDeviceNotEnrolledError)
    return CLOUD_ACCOUNT_STRINGS.deviceNotEnrolledError;
  if (cause instanceof SyncAccessDeniedError) return CLOUD_ACCOUNT_STRINGS.accessDeniedError;
  if (cause instanceof SyncContractVersionUnsupportedError)
    return CLOUD_ACCOUNT_STRINGS.contractUnsupportedError;
  return cause instanceof Error ? cause.message : CLOUD_ACCOUNT_STRINGS.error;
}

async function loadCloudSnapshot(configured: boolean): Promise<{
  session: Session | null;
  enrollment: DeviceEnrollment | null;
  workplaces: OwnedWorkplace[];
}> {
  if (!configured) return { session: null, enrollment: null, workplaces: [] };
  const session = await cloudAuthService.getSession();
  if (!session) return { session: null, enrollment: null, workplaces: [] };
  const enrollment = await cloudAuthService.enrollCurrentDevice();
  const { workplaces } = await cloudAuthService.listOwnedCloudWorkplaces(enrollment);
  return { session, enrollment, workplaces };
}

export function useCloudAccountViewModel() {
  const configured = isSupabaseConfigured();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [session, setSession] = useState<Session | null>(null);
  const [enrollment, setEnrollment] = useState<DeviceEnrollment | null>(null);
  const [workplaces, setWorkplaces] = useState<OwnedWorkplace[]>([]);
  const [loading, setLoading] = useState(configured);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const applySnapshot = useCallback(
    (snapshot: {
      session: Session | null;
      enrollment: DeviceEnrollment | null;
      workplaces: OwnedWorkplace[];
    }) => {
      setSession(snapshot.session);
      setEnrollment(snapshot.enrollment);
      setWorkplaces(snapshot.workplaces);
    },
    [],
  );
  const run = useCallback(
    async (action: () => Promise<void>) => {
      setLoading(true);
      setError(null);
      setNotice(null);
      try {
        await action();
        applySnapshot(await loadCloudSnapshot(configured));
      } catch (cause) {
        setError(formatCloudAccountError(cause));
      } finally {
        setLoading(false);
      }
    },
    [applySnapshot, configured],
  );
  useEffect(() => {
    if (!configured) return;
    let active = true;
    void loadCloudSnapshot(true)
      .then(snapshot => {
        if (active) applySnapshot(snapshot);
      })
      .catch(cause => {
        if (active) setError(formatCloudAccountError(cause));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [applySnapshot, configured]);
  const retry = () => run(async () => {});
  const signIn = () =>
    run(async () => {
      await cloudAuthService.signInWithEmail({ email: email.trim(), password });
      setPassword('');
    });
  const signUp = () =>
    run(async () => {
      const result = await cloudAuthService.signUpWithEmail({ email: email.trim(), password });
      setPassword('');
      if (result.user && !result.session) {
        setNotice(CLOUD_ACCOUNT_STRINGS.confirmationRequired);
      }
    });
  const signOut = () =>
    run(async () => {
      await cloudAuthService.signOut();
    });
  return {
    configured,
    email,
    setEmail,
    password,
    setPassword,
    session,
    enrollment,
    workplaces,
    loading,
    error,
    notice,
    retry,
    signIn,
    signUp,
    signOut,
  };
}
export type CloudAccountViewModel = ReturnType<typeof useCloudAccountViewModel>;
