import { useFocusEffect } from 'expo-router';
import { useProfilePrefs } from '@/src/hooks/useProfilePrefs';
import { cloudAuthService, isSupabaseConfigured } from '@/src/services/sync';
import { CLOUD_ACCOUNT_STRINGS } from '@/src/constants/copy/domains/cloudAccountStrings';
import { analytics } from '@/src/services/analytics';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { useCallback, useEffect, useRef, useState } from 'react';

export interface PersonalizationViewModel {
  draftName: string;
  setDraftName: (value: string) => void;
  commitName: (scope?: 'device' | 'account') => void;
  onOpenPrivacyNotice: () => void;
  profileStatus?: string;
  profileError?: string | null;
  isDirty?: boolean;
  isSaving?: boolean;
  canSaveLocalFallback?: boolean;
}

export function usePersonalizationViewModel(): PersonalizationViewModel {
  const { userName, setUserName: persistUserName } = useProfilePrefs();
  const [draftName, setDraftNameState] = useState(userName);
  const [isDraftDirty, setIsDraftDirty] = useState(false);
  const [profileStatus, setProfileStatus] = useState(CLOUD_ACCOUNT_STRINGS.profileLocal);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [canSaveLocalFallback, setCanSaveLocalFallback] = useState(false);
  const saving = useRef(false);

  const account = useRef<Promise<string | null | undefined>>(Promise.resolve(null));
  const applySessionStatus = useCallback(
    (session: { user: { id: string; email?: string | null } } | null) => {
      setProfileStatus(
        session
          ? `${CLOUD_ACCOUNT_STRINGS.profileConnected} · ${session.user.email ?? ''}`
          : CLOUD_ACCOUNT_STRINGS.profileLocal,
      );
      setProfileError(null);
    },
    [],
  );

  useFocusEffect(
    useCallback(() => {
      if (!isSupabaseConfigured()) return;
      let active = true;
      account.current = cloudAuthService
        .getSession()
        .then(session => {
          if (active) applySessionStatus(session);
          return session?.user.id ?? null;
        })
        .catch(() => {
          if (active) setProfileError(CLOUD_ACCOUNT_STRINGS.profileStatusFailed);
          return undefined;
        });
      return () => {
        active = false;
      };
    }, [applySessionStatus]),
  );

  useEffect(() => {
    if (
      !isSupabaseConfigured() ||
      typeof cloudAuthService.subscribeToAuthStateChange !== 'function'
    ) {
      return;
    }
    return cloudAuthService.subscribeToAuthStateChange(session => {
      account.current = Promise.resolve(session?.user.id ?? null);
      applySessionStatus(session);
    });
  }, [applySessionStatus]);
  const previousUserNameRef = useRef(userName);

  useEffect(() => {
    const hasUserNameChanged = userName !== previousUserNameRef.current;
    previousUserNameRef.current = userName;
    if (hasUserNameChanged && !isDraftDirty && userName !== draftName) {
      setDraftNameState(userName);
    }
  }, [draftName, isDraftDirty, userName]);

  const draftAccount = useRef<typeof account.current | null>(null);
  const setDraftName = useCallback(
    (value: string) => {
      const trimmed = value.trim();
      if (trimmed === userName) {
        draftAccount.current = null;
        setProfileError(null);
        setCanSaveLocalFallback(false);
      } else {
        draftAccount.current ??= account.current;
      }
      setDraftNameState(value);
      setIsDraftDirty(trimmed !== userName);
    },
    [userName],
  );

  const commitName = useCallback(
    (scope: 'device' | 'account' = 'account') => {
      const normalizedName = draftName.trim();
      if (!normalizedName) {
        draftAccount.current = null;
        setDraftNameState(userName);
        setIsDraftDirty(false);
        setProfileError(null);
        setCanSaveLocalFallback(false);
        return;
      }
      if (normalizedName === userName || saving.current) return;
      saving.current = true;
      setIsSaving(true);
      setProfileError(null);
      setCanSaveLocalFallback(false);
      void (async () => {
        try {
          if (scope === 'account' && isSupabaseConfigured()) {
            const expectedId = await (draftAccount.current ?? account.current);
            if (expectedId === undefined)
              throw new Error(CLOUD_ACCOUNT_STRINGS.profileStatusFailed);
            const session = await cloudAuthService.getSession();
            if ((session?.user.id ?? null) !== expectedId)
              throw new Error(CLOUD_ACCOUNT_STRINGS.profileAccountChanged);
            if (session) await cloudAuthService.updateDisplayName(session.user.id, normalizedName);
            if ((await cloudAuthService.getSession())?.user.id !== session?.user.id)
              throw new Error(CLOUD_ACCOUNT_STRINGS.profileAccountChanged);
          }
          draftAccount.current = null;
          persistUserName(normalizedName);
          analytics.trackFeatureUsage('settings', 'change_name', {
            name_length: normalizedName.length,
          });
          setDraftNameState(normalizedName);
          setIsDraftDirty(false);
          setCanSaveLocalFallback(false);
        } catch (cause) {
          setProfileError(
            cause instanceof Error ? cause.message : CLOUD_ACCOUNT_STRINGS.profileSaveFailed,
          );
          if (scope === 'account') setCanSaveLocalFallback(true);
        } finally {
          saving.current = false;
          setIsSaving(false);
        }
      })();
    },
    [draftName, persistUserName, userName],
  );

  const isDirty = isDraftDirty && draftName.trim().length > 0;

  return {
    draftName,
    setDraftName,
    commitName,
    profileStatus,
    profileError,
    isDirty,
    isSaving,
    canSaveLocalFallback,
    onOpenPrivacyNotice: AppNavigation.toPrivacyNotice,
  };
}
