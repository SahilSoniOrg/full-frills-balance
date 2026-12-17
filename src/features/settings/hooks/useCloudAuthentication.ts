import { useCallback, useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import type { CloudAuthMode } from '@/src/components/settings/CloudAuthCard';
import { CLOUD_ACCOUNT_STRINGS as strings } from '@/src/constants/copy/domains/cloudAccountStrings';
import { recoverySetupCopy } from '@/src/constants/copy/domains/recoverySetup';
import { storage } from '@/src/data/storage/storage';
import { toast } from '@/src/services/feedback/alerts';
import { cloudAuthService } from '@/src/services/sync';
import type { CloudOAuthProvider } from '@/src/services/sync/CloudAuthService';

const pendingKey = 'cloud_confirmation_email';
const validEmail = (email: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

export function useCloudAuthentication({
  session,
  profileName,
  setProfileError,
  setError,
  setSession,
  setPostAuthGuidance,
  refreshSnapshot,
}: {
  session: Session | null;
  profileName: string;
  setProfileError: (value: string | null) => void;
  setError: (value: string | null) => void;
  setSession: (value: Session) => void;
  setPostAuthGuidance: (value: boolean) => void;
  refreshSnapshot: () => Promise<void>;
}) {
  const [confirmationEmail, setConfirmationEmail] = useState(
    () => storage.getString(pendingKey) || '',
  );
  const [authMode, setAuthMode] = useState<CloudAuthMode>('signIn');
  const [email, setEmail] = useState(() => storage.getString(pendingKey) || '');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [isAuthSubmitting, setIsAuthSubmitting] = useState(false);
  const [isResettingPassword, setIsResettingPassword] = useState(false);
  const lock = useRef(false);
  const clearConfirmation = useCallback(() => {
    storage.remove(pendingKey);
    storage.remove('cloud_confirmation_pending');
    setConfirmationEmail('');
  }, []);
  useEffect(() => {
    // A session can arrive through an external auth event.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (session) clearConfirmation();
  }, [session, clearConfirmation]);
  const changeConfirmationEmail = useCallback(() => {
    clearConfirmation();
    setAuthMode('signUp');
    setPassword('');
    setError(null);
  }, [clearConfirmation, setError]);
  const confirmedSignIn = useCallback(() => {
    clearConfirmation();
    setAuthMode('signIn');
    setError(null);
  }, [clearConfirmation, setError]);
  const updateEmail = useCallback((value: string) => {
    setEmail(value);
    setEmailError(null);
  }, []);
  const updatePassword = useCallback((value: string) => {
    setPassword(value);
    setPasswordError(null);
  }, []);
  const toggleShowPassword = useCallback(() => setShowPassword(value => !value), []);
  const submitAuth = useCallback(async () => {
    if (lock.current) return;
    let valid = true;
    if (!validEmail(email)) {
      setEmailError(strings.invalidEmailError);
      valid = false;
    }
    if (password.length < 6) {
      setPasswordError(strings.shortPasswordError);
      valid = false;
    }
    const name = profileName.trim();
    if (authMode === 'signUp' && !name) {
      setProfileError(strings.profileNameRequired);
      valid = false;
    }
    if (!valid) return;
    lock.current = true;
    setIsAuthSubmitting(true);
    setError(null);
    setProfileError(null);
    try {
      const result =
        authMode === 'signIn'
          ? await cloudAuthService.signInWithEmail({ email: email.trim(), password })
          : await cloudAuthService.signUpWithEmail({
              email: email.trim(),
              password,
              displayName: name,
            });
      setPassword('');
      const current = await cloudAuthService.getSession();
      if (current?.user.id !== result.session?.user.id) throw new Error();
      if (authMode === 'signUp' && !result.session) {
        storage.set(pendingKey, email.trim());
        storage.remove('cloud_confirmation_pending');
        setConfirmationEmail(email.trim());
      }
      if (result.session) {
        clearConfirmation();
        setSession(result.session);
        setPostAuthGuidance(true);
        await refreshSnapshot();
      }
    } catch {
      setError(strings.error);
    } finally {
      lock.current = false;
      setIsAuthSubmitting(false);
    }
  }, [
    authMode,
    email,
    password,
    profileName,
    setProfileError,
    setError,
    setSession,
    setPostAuthGuidance,
    refreshSnapshot,
    clearConfirmation,
  ]);
  const submitOAuth = useCallback(
    async (provider: CloudOAuthProvider) => {
      if (lock.current) return;
      lock.current = true;
      setIsAuthSubmitting(true);
      setError(null);
      setProfileError(null);
      try {
        const result = await cloudAuthService.signInWithOAuth(provider);
        if (!result) return;
        if ((await cloudAuthService.getSession())?.user.id !== result.user.id) throw new Error();
        clearConfirmation();
        setSession(result);
        setPostAuthGuidance(true);
        await refreshSnapshot();
      } catch {
        setError(strings.error);
      } finally {
        lock.current = false;
        setIsAuthSubmitting(false);
      }
    },
    [
      clearConfirmation,
      refreshSnapshot,
      setError,
      setProfileError,
      setSession,
      setPostAuthGuidance,
    ],
  );
  const resendConfirmation = useCallback(async () => {
    if (lock.current || !confirmationEmail) return;
    lock.current = true;
    setIsAuthSubmitting(true);
    setError(null);
    try {
      await cloudAuthService.resendConfirmation(confirmationEmail);
      toast.info(recoverySetupCopy().confirmationResent(confirmationEmail));
    } catch {
      setError(strings.error);
    } finally {
      lock.current = false;
      setIsAuthSubmitting(false);
    }
  }, [confirmationEmail, setError]);
  const requestPasswordReset = useCallback(async () => {
    if (lock.current) return;
    if (!validEmail(email)) {
      setEmailError(strings.forgotPasswordNeedEmail);
      return;
    }
    lock.current = true;
    setIsResettingPassword(true);
    setError(null);
    try {
      await cloudAuthService.requestPasswordReset(email.trim());
      toast.info(recoverySetupCopy().resetSent(email.trim()));
    } catch {
      setError(strings.error);
    } finally {
      lock.current = false;
      setIsResettingPassword(false);
    }
  }, [email, setError]);
  return {
    authMode,
    setAuthMode,
    email,
    setEmail: updateEmail,
    password,
    setPassword: updatePassword,
    showPassword,
    toggleShowPassword,
    emailError,
    passwordError,
    confirmationPending: Boolean(confirmationEmail),
    confirmationEmail,
    resendConfirmation,
    changeConfirmationEmail,
    confirmedSignIn,
    isAuthSubmitting,
    isResettingPassword,
    submitAuth,
    submitOAuth,
    requestPasswordReset,
  };
}
