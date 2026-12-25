import { validEmail, authMessage } from '@/src/services/sync/cloudAuthFeedback';
import { AppButton, AppInput, AppText, ErrorStateView, LoadingView } from '@/src/components/core';
import { recoverySetupCopy } from '@/src/constants/copy/domains/recoverySetup';
import { CLOUD_ACCOUNT_STRINGS as strings } from '@/src/constants/copy/domains/cloudAccountStrings';
import { Stack } from '@/src/design-system';
import { cloudAuthService } from '@/src/services/sync';
import {
  forgetRecoveryLink,
  verifyRecoveryLink,
  type VerifiedRecovery,
} from '@/src/services/sync/recoveryAuth';
import {
  clearRecoverySessionLocally,
  saveRecoveryPassword,
} from '@/src/services/sync/supabaseClient';
import {
  clearRecoveryLink,
  getRecoveryLink,
  subscribeRecoveryLink,
} from '@/src/services/sync/recoveryLink';
import { router } from 'expo-router';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { SettingsLayout } from './SettingsLayout';

type Recovery = VerifiedRecovery & { link: string };
let cleanupTimer: ReturnType<typeof setTimeout> | undefined;

export default function ResetPasswordScreen() {
  const copy = recoverySetupCopy();
  const link = useSyncExternalStore(subscribeRecoveryLink, getRecoveryLink, getRecoveryLink);
  const [recovery, setRecovery] = useState<Recovery | null>(null);
  const [loading, setLoading] = useState(Boolean(link));
  const [error, setError] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [email, setEmail] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (cleanupTimer) clearTimeout(cleanupTimer);
    return () => {
      cleanupTimer = setTimeout(() => {
        forgetRecoveryLink();
        clearRecoverySessionLocally();
        clearRecoveryLink();
      }, 0);
    };
  }, []);

  useEffect(() => {
    let active = true;
    // Reset sensitive input when a new recovery link arrives.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setRecovery(null);
    setPassword('');
    setError(null);
    if (!link) {
      setLoading(false);
      return () => {
        active = false;
      };
    }
    setDone(false);
    setLoading(true);
    void verifyRecoveryLink(link)
      .then(value => {
        if (active) setRecovery({ ...value, link });
      })
      .catch(() => {
        if (active) setError(copy.invalidLink);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [link, copy.invalidLink]);

  const clear = () => {
    setRecovery(null);
    setPassword('');
    forgetRecoveryLink();
    clearRecoverySessionLocally();
    clearRecoveryLink();
  };

  const submit = async () => {
    if (busy || password.length < 6 || !recovery || recovery.link !== link) return;
    setBusy(true);
    setError(null);
    try {
      await saveRecoveryPassword(recovery.accessToken, password);
      if (getRecoveryLink() !== recovery.link) return;
      clear();
      setDone(true);
    } catch {
      if (getRecoveryLink() === recovery.link) setError(copy.recoveryFailed);
    } finally {
      setBusy(false);
    }
  };

  const requestLink = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (!validEmail(email)) {
        setError(strings.forgotPasswordNeedEmail);
        return;
      }
      await cloudAuthService.requestPasswordReset(email.trim());
      setNotice(copy.resetSent(email.trim()));
    } catch (cause) {
      setError(authMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  const exit = () => {
    clear();
    router.replace('/');
  };

  return (
    <SettingsLayout title={strings.resetPasswordTitle} showBack={false}>
      <Stack gap="md">
        <LoadingView loading={loading && !done} variant="inline" />
        {!done && error && <ErrorStateView variant="inline" message={error} />}
        {done ? (
          <>
            <AppText testID="reset-password-success">{strings.resetPasswordSuccess}</AppText>
            <AppButton testID="reset-password-continue" onPress={exit}>
              {strings.resetPasswordContinue}
            </AppButton>
          </>
        ) : recovery && recovery.link === link ? (
          <>
            <AppText>{copy.resettingPasswordFor(recovery.email)}</AppText>
            <AppInput
              label={strings.resetPasswordNewPassword}
              secureTextEntry={!showPassword}
              textContentType="newPassword"
              value={password}
              editable={!busy}
              onChangeText={setPassword}
              testID="reset-password-input"
            />
            <AppText variant="bodySmall" color="secondary">
              {copy.passwordRule}
            </AppText>
            <AppButton variant="ghost" onPress={() => setShowPassword(value => !value)}>
              {showPassword ? strings.hidePassword : strings.showPassword}
            </AppButton>
            <AppButton
              disabled={password.length < 6 || busy}
              loading={busy}
              onPress={() => void submit()}
              testID="reset-password-save"
            >
              {strings.resetPasswordSave}
            </AppButton>
            <AppButton variant="secondary" disabled={busy} onPress={exit}>
              {copy.cancel}
            </AppButton>
          </>
        ) : !loading ? (
          <>
            <AppText variant="bodySmall" color="secondary">
              {copy.resetInstructions}
            </AppText>
            <AppInput
              label={strings.email}
              value={email}
              onChangeText={setEmail}
              autoCapitalize="none"
              keyboardType="email-address"
              editable={!busy}
            />
            {notice && <AppText>{notice}</AppText>}
            <AppButton disabled={busy} loading={busy} onPress={() => void requestLink()}>
              {copy.requestLink}
            </AppButton>
            <AppButton
              variant="secondary"
              disabled={busy}
              testID="reset-password-error-continue"
              onPress={exit}
            >
              {copy.cancel}
            </AppButton>
          </>
        ) : (
          <AppButton variant="secondary" onPress={exit}>
            {copy.cancel}
          </AppButton>
        )}
      </Stack>
    </SettingsLayout>
  );
}
