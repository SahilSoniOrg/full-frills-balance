import {
  getWebOAuthFailure,
  setWebOAuthFailure,
  subscribeWebOAuthFailure,
} from '@/src/services/sync/webOAuthCallback';
import { validEmail, authMessage } from '@/src/services/sync/cloudAuthFeedback';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Session } from '@supabase/supabase-js';
import type { CloudAuthMode } from '@/src/components/settings/CloudAuthCard';
import { CLOUD_ACCOUNT_STRINGS as strings } from '@/src/constants/copy/domains/cloudAccountStrings';
import { recoverySetupCopy } from '@/src/constants/copy/domains/recoverySetup';
import { storage } from '@/src/data/storage/storage';
import { toast } from '@/src/services/feedback/alerts';
import { cloudAuthService } from '@/src/services/sync';
import type { CloudOAuthProvider } from '@/src/services/sync/CloudAuthService';

const pendingKey = 'cloud_confirmation_email';
export function useCloudAuthentication({
  session,
  profileName = '',
  setProfileError,
  onAuthenticated,
  onResetSent,
  allowSignUp = true,
}: {
  session?: Session | null;
  profileName?: string;
  setProfileError?: (value: string | null) => void;
  onAuthenticated: (session: Session) => Promise<void>;
  onResetSent?: (message: string | null) => void;
  allowSignUp?: boolean;
}) {
  const webFailed = useSyncExternalStore(
    subscribeWebOAuthFailure,
    getWebOAuthFailure,
    getWebOAuthFailure,
  );
  const [authError, setAuthError] = useState<string | null>(null);
  const setError = useCallback((message: string | null) => {
    setWebOAuthFailure(false);
    setAuthError(message);
  }, []);
  const [confirmationEmail, setConfirmationEmail] = useState(
    () => (allowSignUp && storage.getString(pendingKey)) || '',
  );
  const [authMode, setMode] = useState<CloudAuthMode>(confirmationEmail ? 'signUp' : 'signIn');
  const [email, setEmail] = useState(confirmationEmail);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [isAuthSubmitting, setIsAuthSubmitting] = useState(false);
  const [isResettingPassword, setIsResettingPassword] = useState(false);
  const lock = useRef(false);
  const clearConfirmation = useCallback(() => {
    setWebOAuthFailure(false);
    storage.remove(pendingKey);
    storage.remove('cloud_confirmation_pending');
    setConfirmationEmail('');
  }, []);
  useEffect(() => {
    // A session can arrive through an external auth event.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (session) clearConfirmation();
  }, [session, clearConfirmation]);
  const setAuthMode = useCallback(
    (mode: CloudAuthMode) => {
      if (lock.current) return;
      setMode(allowSignUp ? mode : 'signIn');
      setError(null);
      setEmailError(null);
      setPasswordError(null);
      setProfileError?.(null);
      setShowPassword(false);
    },
    [allowSignUp, setProfileError, setError],
  );
  const changeConfirmationEmail = useCallback(() => {
    clearConfirmation();
    setAuthMode(authMode);
    setPassword('');
  }, [clearConfirmation, setAuthMode, authMode]);
  const confirmedSignIn = useCallback(() => {
    clearConfirmation();
    setAuthMode('signIn');
  }, [clearConfirmation, setAuthMode]);
  const updateEmail = useCallback(
    (value: string) => {
      setEmail(value);
      setEmailError(null);
      setError(null);
      onResetSent?.(null);
    },
    [onResetSent, setError],
  );
  const updatePassword = useCallback(
    (value: string) => {
      setPassword(value);
      setPasswordError(null);
      setError(null);
    },
    [setError],
  );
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
    if (allowSignUp && authMode === 'signUp' && !name) {
      setProfileError?.(strings.profileNameRequired);
      valid = false;
    }
    if (!valid) return;
    lock.current = true;
    setIsAuthSubmitting(true);
    setError(null);
    onResetSent?.(null);
    setProfileError?.(null);
    try {
      const result =
        !allowSignUp || authMode === 'signIn'
          ? await cloudAuthService.signInWithEmail({ email: email.trim(), password })
          : await cloudAuthService.signUpWithEmail({
              email: email.trim(),
              password,
              displayName: name,
            });
      setPassword('');
      const current = await cloudAuthService.getSession();
      if (current?.user.id !== result.session?.user.id) throw new Error();
      if (!result.session) {
        if (!allowSignUp || authMode !== 'signUp') throw new Error();
        storage.set(pendingKey, email.trim());
        storage.remove('cloud_confirmation_pending');
        setConfirmationEmail(email.trim());
      }
      if (result.session) {
        clearConfirmation();
        await onAuthenticated(result.session);
      }
    } catch (error) {
      if (
        authMode === 'signIn' &&
        error &&
        typeof error === 'object' &&
        'code' in error &&
        error.code === 'email_not_confirmed'
      ) {
        setPassword('');
        setShowPassword(false);
        setConfirmationEmail(email.trim());
      } else {
        setError(authMessage(error));
      }
    } finally {
      lock.current = false;
      setIsAuthSubmitting(false);
    }
  }, [
    authMode,
    setError,
    email,
    password,
    profileName,
    setProfileError,
    allowSignUp,
    onResetSent,
    onAuthenticated,
    clearConfirmation,
  ]);
  const submitOAuth = useCallback(
    async (provider: CloudOAuthProvider) => {
      if (lock.current) return;
      lock.current = true;
      setIsAuthSubmitting(true);
      setError(null);
      onResetSent?.(null);
      setProfileError?.(null);
      try {
        const result = await cloudAuthService.signInWithOAuth(provider);
        if (!result) return;
        if ((await cloudAuthService.getSession())?.user.id !== result.user.id) throw new Error();
        clearConfirmation();
        setPassword('');
        await onAuthenticated(result);
      } catch (error) {
        setError(authMessage(error));
      } finally {
        lock.current = false;
        setIsAuthSubmitting(false);
      }
    },
    [clearConfirmation, onAuthenticated, onResetSent, setProfileError, setError],
  );
  const resendConfirmation = useCallback(async () => {
    if (lock.current || !confirmationEmail) return;
    lock.current = true;
    setIsAuthSubmitting(true);
    setError(null);
    try {
      await cloudAuthService.resendConfirmation(confirmationEmail);
      toast.info(recoverySetupCopy().confirmationResent(confirmationEmail));
    } catch (error) {
      setError(authMessage(error));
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
    onResetSent?.(null);
    try {
      await cloudAuthService.requestPasswordReset(email.trim());
      const notice = recoverySetupCopy().resetSent(email.trim());
      if (onResetSent) onResetSent(notice);
      else toast.info(notice);
    } catch (error) {
      setError(authMessage(error));
    } finally {
      lock.current = false;
      setIsResettingPassword(false);
    }
  }, [email, onResetSent, setError]);
  return {
    authError: authError ?? (webFailed ? strings.oauthFailed : null),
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
