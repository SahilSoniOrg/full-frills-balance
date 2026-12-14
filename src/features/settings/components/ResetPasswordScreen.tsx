import { AppButton, AppInput, AppText, ErrorStateView, LoadingView } from '@/src/components/core';
import { CLOUD_ACCOUNT_STRINGS as strings } from '@/src/constants/copy/domains/cloudAccountStrings';
import { Stack } from '@/src/design-system';
import { getSupabaseClient } from '@/src/services/sync/supabaseClient';
import {
  captureRecoveryLink,
  clearRecoveryLink,
  getRecoveryLink,
  subscribeRecoveryLink,
} from '@/src/services/sync/recoveryLink';
import { router } from 'expo-router';
import * as Linking from 'expo-linking';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import { SettingsLayout } from './SettingsLayout';

export default function ResetPasswordScreen() {
  const link = useSyncExternalStore(subscribeRecoveryLink, getRecoveryLink, getRecoveryLink);
  const [authState, setAuthState] = useState<{
    link: string | null;
    ready: boolean;
    loading: boolean;
    error: string | null;
  }>({ link: null, ready: false, loading: true, error: null });
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const isCurrentLink = authState.link === link;
  const ready = isCurrentLink ? authState.ready : false;
  const loading = isCurrentLink ? authState.loading : true;
  const error = submitError ?? (isCurrentLink ? authState.error : null);

  useEffect(() => {
    if (link) return;
    let active = true;
    void Linking.getInitialURL()
      .then(url => {
        captureRecoveryLink(url);
        if (active && !getRecoveryLink()) {
          setAuthState({
            link: null,
            ready: false,
            loading: false,
            error: strings.resetPasswordInvalidLink,
          });
        }
      })
      .catch(() => {
        if (active) {
          setAuthState({
            link: null,
            ready: false,
            loading: false,
            error: strings.resetPasswordInvalidLink,
          });
        }
      });
    return () => {
      active = false;
    };
  }, [link]);

  useEffect(() => {
    if (!link) return;
    let active = true;
    const authenticate = async () => {
      const url = new URL(link);
      const fragment = new URLSearchParams(url.hash.slice(1));
      const linkError =
        fragment.get('error_description') ?? url.searchParams.get('error_description');
      if (linkError) throw new Error(linkError);
      const accessToken = fragment.get('access_token');
      const refreshToken = fragment.get('refresh_token');
      const code = url.searchParams.get('code');
      const client = getSupabaseClient();
      if (accessToken && refreshToken) {
        const { error: authError } = await client.auth.setSession({
          access_token: accessToken,
          refresh_token: refreshToken,
        });
        if (authError) throw authError;
      } else if (code && Platform.OS !== 'web') {
        const flowId = url.searchParams.get('sb_flow_id');
        const { error: authError } = await client.auth.exchangeCodeForSession(
          code,
          flowId ? { flowId } : undefined,
        );
        if (authError) throw authError;
      } else if (Platform.OS === 'web') {
        const { data, error: authError } = await client.auth.getSession();
        if (authError) throw authError;
        if (!data.session) throw new Error(strings.resetPasswordInvalidLink);
      } else {
        throw new Error(strings.resetPasswordInvalidLink);
      }
    };
    void authenticate()
      .then(() => {
        if (active) setAuthState({ link, ready: true, loading: false, error: null });
      })
      .catch(cause => {
        if (active) {
          setAuthState({
            link,
            ready: false,
            loading: false,
            error: cause instanceof Error ? cause.message : strings.resetPasswordInvalidLink,
          });
        }
      });
    return () => {
      active = false;
    };
  }, [link]);

  const submit = async () => {
    if (busy || password.length < 6) return;
    setBusy(true);
    setSubmitError(null);
    try {
      const { error: updateError } = await getSupabaseClient().auth.updateUser({ password });
      if (updateError) throw updateError;
      setPassword('');
      clearRecoveryLink();
      setDone(true);
    } catch (cause) {
      setSubmitError(cause instanceof Error ? cause.message : strings.error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <SettingsLayout title={strings.resetPasswordTitle} showBack={false}>
      <Stack gap="md">
        <LoadingView loading={loading && !error} variant="inline" />
        {error && <ErrorStateView variant="inline" message={error} />}
        {error && !ready && (
          <AppButton
            variant="secondary"
            testID="reset-password-error-continue"
            onPress={() => {
              clearRecoveryLink();
              router.replace('/');
            }}
          >
            {strings.resetPasswordContinue}
          </AppButton>
        )}
        {done ? (
          <>
            <AppText testID="reset-password-success">{strings.resetPasswordSuccess}</AppText>
            <AppButton testID="reset-password-continue" onPress={() => router.replace('/')}>
              {strings.resetPasswordContinue}
            </AppButton>
          </>
        ) : ready ? (
          <>
            <AppInput
              label={strings.resetPasswordNewPassword}
              secureTextEntry
              textContentType="newPassword"
              value={password}
              onChangeText={setPassword}
              testID="reset-password-input"
            />
            <AppButton
              disabled={password.length < 6 || busy}
              loading={busy}
              onPress={() => void submit()}
              testID="reset-password-save"
            >
              {strings.resetPasswordSave}
            </AppButton>
          </>
        ) : null}
      </Stack>
    </SettingsLayout>
  );
}
