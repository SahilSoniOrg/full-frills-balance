import { useProfilePrefs } from '@/src/hooks/useProfilePrefs';
import { cloudAuthService, isSupabaseConfigured } from '@/src/services/sync';
import { CLOUD_ACCOUNT_STRINGS } from '@/src/constants/copy/domains/cloudAccountStrings';
import { analytics } from '@/src/services/analytics';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { useCallback, useEffect, useRef, useState } from 'react';

export interface PersonalizationViewModel {
  draftName: string;
  setDraftName: (value: string) => void;
  commitName: () => void;
  onOpenPrivacyNotice: () => void;
  profileStatus?: string;
  profileError?: string | null;
}

export function usePersonalizationViewModel(): PersonalizationViewModel {
  const { userName, setUserName: persistUserName } = useProfilePrefs();
  const [draftName, setDraftNameState] = useState(userName);
  const [isDraftDirty, setIsDraftDirty] = useState(false);
  const [profileStatus, setProfileStatus] = useState(CLOUD_ACCOUNT_STRINGS.profileLocal);
  const [profileError, setProfileError] = useState<string | null>(null);
  const saving = useRef(false);

  useEffect(() => {
    if (!isSupabaseConfigured()) return;
    let active = true;
    void cloudAuthService
      .getSession()
      .then(session => {
        if (active)
          setProfileStatus(
            session
              ? `${CLOUD_ACCOUNT_STRINGS.profileConnected} · ${session.user.email ?? ''}`
              : CLOUD_ACCOUNT_STRINGS.profileLocal,
          );
      })
      .catch(() => {
        if (active) setProfileError(CLOUD_ACCOUNT_STRINGS.profileStatusFailed);
      });
    return () => {
      active = false;
    };
  }, []);
  const previousUserNameRef = useRef(userName);

  useEffect(() => {
    const hasUserNameChanged = userName !== previousUserNameRef.current;
    previousUserNameRef.current = userName;
    if (hasUserNameChanged && !isDraftDirty && userName !== draftName) {
      setDraftNameState(userName);
    }
  }, [draftName, isDraftDirty, userName]);

  const setDraftName = useCallback(
    (value: string) => {
      setDraftNameState(value);
      setIsDraftDirty(value.trim() !== userName);
    },
    [userName],
  );

  const commitName = useCallback(() => {
    const normalizedName = draftName.trim();
    if (!normalizedName) {
      setDraftNameState(userName);
      setIsDraftDirty(false);
      return;
    }
    if (normalizedName === userName || saving.current) return;
    saving.current = true;
    setProfileError(null);
    void (async () => {
      try {
        if (isSupabaseConfigured()) {
          const session = await cloudAuthService.getSession();
          if (session) await cloudAuthService.updateDisplayName(session.user.id, normalizedName);
          if ((await cloudAuthService.getSession())?.user.id !== session?.user.id)
            throw new Error(CLOUD_ACCOUNT_STRINGS.profileAccountChanged);
        }
        persistUserName(normalizedName);
        analytics.trackFeatureUsage('settings', 'change_name', {
          name_length: normalizedName.length,
        });
        setDraftNameState(normalizedName);
        setIsDraftDirty(false);
      } catch (cause) {
        setProfileError(
          cause instanceof Error ? cause.message : CLOUD_ACCOUNT_STRINGS.profileSaveFailed,
        );
      } finally {
        saving.current = false;
      }
    })();
  }, [draftName, persistUserName, userName]);

  return {
    draftName,
    setDraftName,
    commitName,
    profileStatus,
    profileError,
    onOpenPrivacyNotice: AppNavigation.toPrivacyNotice,
  };
}
