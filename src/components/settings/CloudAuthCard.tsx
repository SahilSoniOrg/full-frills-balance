import { useEffect, useRef, useState } from 'react';
import { Pressable, type TextInput } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import {
  AppButton,
  AppCard,
  AppInput,
  AppSegmentedControl,
  AppText,
  Icon,
  IconButton,
} from '@/src/components/core';
import { BorderWidth, Shape, Size } from '@/src/constants/design-tokens';
import { recoverySetupCopy } from '@/src/constants/copy/domains/recoverySetup';
import { CLOUD_ACCOUNT_STRINGS as strings } from '@/src/constants/copy/domains/cloudAccountStrings';
import { Box, Stack } from '@/src/design-system';
import { useTheme } from '@/src/hooks/use-theme';

export type CloudAuthMode = 'signIn' | 'signUp';

export interface CloudAuthCardProps {
  authMode: CloudAuthMode;
  setAuthMode: (mode: CloudAuthMode) => void;
  email: string;
  setEmail: (email: string) => void;
  password: string;
  setPassword: (password: string) => void;
  showPassword: boolean;
  toggleShowPassword: () => void;
  emailError: string | null;
  passwordError: string | null;
  profileName: string;
  setProfileName: (name: string) => void;
  profileError: string | null;
  confirmationPending: boolean;
  confirmationEmail?: string;
  resendConfirmation?: () => Promise<void>;
  changeConfirmationEmail?: () => void;
  confirmedSignIn?: () => void;
  isAuthSubmitting: boolean;
  isResettingPassword: boolean;
  submitAuth: () => Promise<void>;
  submitOAuth: (provider: 'apple' | 'google') => Promise<void>;
  requestPasswordReset: () => Promise<void>;
  compact?: boolean;
  title?: string;
  subtitle?: string;
  initialEmailExpanded?: boolean;
  showSignUpName?: boolean;
  allowSignUp?: boolean;
}

const AUTH_MODE_OPTIONS = [
  { id: 'signIn', label: strings.signIn },
  { id: 'signUp', label: strings.signUp },
] as const;

export function CloudAuthCard(props: CloudAuthCardProps) {
  const { theme } = useTheme();
  const copy = recoverySetupCopy();
  const passwordRef = useRef<TextInput>(null);
  const needsEmail = Boolean(
    props.confirmationPending || props.emailError || props.passwordError || props.profileError,
  );
  const [emailExpanded, setEmailExpanded] = useState(
    Boolean(props.initialEmailExpanded || needsEmail),
  );
  useEffect(() => {
    // Keep the form expanded after validation messages clear.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (needsEmail) setEmailExpanded(true);
  }, [needsEmail]);
  const allowSignUp = props.allowSignUp !== false;
  const effectiveMode: CloudAuthMode = allowSignUp ? props.authMode : 'signIn';
  const showEmailForm = emailExpanded;
  const disabled = props.isAuthSubmitting || props.isResettingPassword;
  const buttonStyle = {
    flex: 1,
    flexDirection: 'row' as const,
    gap: 8,
    minWidth: Size.buttonXl,
    height: Size.buttonXl,
    borderRadius: Shape.radius.full,
    borderWidth: BorderWidth.thin,
    borderColor: theme.border,
    backgroundColor: theme.surfaceSecondary,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  };
  return (
    <AppCard elevation="none" radius="lg" borderColor="borderSubtle">
      <Stack gap="md">
        <AppText variant="subheading">{props.title ?? strings.authHeroTitle}</AppText>
        <AppText variant="bodySmall" color="secondary">
          {props.subtitle ?? copy.accountOptional}
        </AppText>
        {props.confirmationPending && props.confirmationEmail ? (
          <Stack gap="md">
            <AppText variant="subheading">{copy.confirmationTitle}</AppText>
            <AppText>{copy.confirmationBody(props.confirmationEmail)}</AppText>
            <AppButton
              disabled={disabled}
              loading={props.isAuthSubmitting}
              onPress={() => void props.resendConfirmation?.()}
              testID="cloud-auth-resend"
            >
              {copy.resendConfirmation}
            </AppButton>
            <AppButton
              variant="secondary"
              disabled={disabled}
              onPress={props.confirmedSignIn}
              testID="cloud-auth-confirmed"
            >
              {copy.confirmedSignIn}
            </AppButton>
            <AppButton
              variant="ghost"
              disabled={disabled}
              onPress={props.changeConfirmationEmail}
              testID="cloud-auth-change-email"
            >
              {copy.changeEmail}
            </AppButton>
          </Stack>
        ) : (
          <>
            {!props.compact &&
              [
                strings.authBulletOffline,
                strings.authBulletSelective,
                strings.authBulletSafeSignOut,
              ].map(bullet => (
                <AppText key={bullet} variant="bodySmall" color="secondary">
                  {'• '}
                  {bullet}
                </AppText>
              ))}
            <Box flexDirection="row" justifyContent="center" gap="md">
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ disabled }}
                accessibilityLabel={strings.continueWithApple}
                disabled={disabled}
                onPress={() => void props.submitOAuth('apple')}
                testID="cloud-auth-apple"
                style={buttonStyle}
              >
                <Svg
                  width={Size.iconMd}
                  height={Size.iconMd}
                  viewBox="0 0 24 24"
                  accessibilityElementsHidden
                >
                  <Path
                    fill={theme.text}
                    d="M17.05 12.54c-.03-3.08 2.52-4.58 2.64-4.65-1.44-2.1-3.67-2.39-4.45-2.41-1.87-.2-3.68 1.12-4.63 1.12-.97 0-2.43-1.1-4.02-1.07-2.04.03-3.95 1.22-5 3.05-2.16 3.74-.55 9.24 1.52 12.27 1.03 1.49 2.24 3.15 3.81 3.09 1.54-.06 2.12-.98 3.97-.98 1.83 0 2.38.98 3.99.94 1.65-.02 2.7-1.49 3.7-2.99 1.2-1.7 1.68-3.37 1.7-3.46-.04-.02-3.2-1.22-3.23-4.91zM14.02 3.5C14.85 2.46 15.42 1.05 15.26 0c-1.2.05-2.7.83-3.56 1.85-.77.9-1.46 2.36-1.28 3.68 1.35.1 2.74-.68 3.6-2.03z"
                  />
                </Svg>
                <AppText variant="bodySmall">Apple</AppText>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ disabled }}
                accessibilityLabel={strings.continueWithGoogle}
                disabled={disabled}
                onPress={() => void props.submitOAuth('google')}
                testID="cloud-auth-google"
                style={buttonStyle}
              >
                <Svg
                  width={Size.iconMd}
                  height={Size.iconMd}
                  viewBox="0 0 48 48"
                  accessibilityElementsHidden
                >
                  <Path
                    fill="#4285F4"
                    d="M43.6 24.5c0-1.4-.1-2.8-.4-4.1H24v7.8h11c-.5 2.5-1.9 4.6-4 6v5.1h6.5c3.8-3.5 6.1-8.7 6.1-14.8z"
                  />
                  <Path
                    fill="#34A853"
                    d="M24 44c5.4 0 10-1.8 13.4-4.8l-6.5-5.1c-1.8 1.2-4.1 1.9-6.9 1.9-5.2 0-9.7-3.5-11.3-8.3H6v5.3C9.3 39.5 16.1 44 24 44z"
                  />
                  <Path
                    fill="#FBBC05"
                    d="M12.7 27.7a12 12 0 0 1 0-7.4V15H6a20 20 0 0 0 0 18l6.7-5.3z"
                  />
                  <Path
                    fill="#EA4335"
                    d="M24 12c2.9 0 5.5 1 7.5 3l5.6-5.6C33.9 6.1 29.4 4 24 4 16.1 4 9.3 8.5 6 15l6.7 5.3C14.3 15.5 18.8 12 24 12z"
                  />
                </Svg>
                <AppText variant="bodySmall">Google</AppText>
              </Pressable>
            </Box>
            <Box alignItems="center">
              <AppText variant="bodySmall" color="secondary">
                {strings.orDivider}
              </AppText>
            </Box>
            <AppButton
              variant="secondary"
              onPress={() => setEmailExpanded(value => !value)}
              disabled={disabled}
              testID="cloud-auth-email-toggle"
            >
              {showEmailForm ? strings.hideEmailForm : strings.continueWithEmail}
            </AppButton>
            {showEmailForm && (
              <Stack gap="md">
                {props.confirmationPending && (
                  <AppText variant="bodySmall" color="secondary">
                    {strings.confirmationRequired}
                  </AppText>
                )}
                {allowSignUp && (
                  <AppSegmentedControl
                    options={AUTH_MODE_OPTIONS}
                    value={effectiveMode}
                    onChange={mode => props.setAuthMode(mode as CloudAuthMode)}
                    flex
                    disabled={disabled}
                    size="md"
                    testID="cloud-auth-mode-toggle"
                  />
                )}
                {effectiveMode === 'signUp' && (
                  <AppInput
                    label={strings.profileNameLabel}
                    editable={!disabled}
                    value={props.profileName}
                    onChangeText={props.setProfileName}
                    error={props.profileError ?? undefined}
                    testID="cloud-profile-signup-name"
                  />
                )}
                <AppInput
                  label={strings.email}
                  accessibilityLabel={strings.email}
                  placeholder={strings.emailPlaceholder}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoCorrect={false}
                  textContentType="emailAddress"
                  returnKeyType="next"
                  editable={!disabled}
                  value={props.email}
                  onChangeText={props.setEmail}
                  onSubmitEditing={() => passwordRef.current?.focus()}
                  error={props.emailError ?? undefined}
                  testID="cloud-auth-email-input"
                />
                <Box flexDirection="row" alignItems="flex-end" gap="xs">
                  <Box flex={1}>
                    <AppInput
                      ref={passwordRef}
                      label={strings.password}
                      accessibilityLabel={strings.password}
                      placeholder={strings.passwordPlaceholder}
                      secureTextEntry={!props.showPassword}
                      textContentType={effectiveMode === 'signIn' ? 'password' : 'newPassword'}
                      returnKeyType="done"
                      editable={!disabled}
                      value={props.password}
                      onChangeText={props.setPassword}
                      onSubmitEditing={() => {
                        if (!disabled) void props.submitAuth();
                      }}
                      error={props.passwordError ?? undefined}
                      testID="cloud-auth-password-input"
                    />
                  </Box>
                  <IconButton
                    name={props.showPassword ? Icon.EyeOff : Icon.Eye}
                    variant="clear"
                    iconColor={theme.textSecondary}
                    onPress={props.toggleShowPassword}
                    disabled={disabled}
                    accessibilityLabel={
                      props.showPassword ? strings.hidePassword : strings.showPassword
                    }
                    testID="cloud-auth-toggle-password"
                  />
                </Box>
                <AppButton
                  loading={props.isAuthSubmitting}
                  disabled={disabled || !props.email.trim() || !props.password}
                  onPress={() => void props.submitAuth()}
                  testID="cloud-auth-submit"
                >
                  {effectiveMode === 'signIn' ? strings.signIn : strings.signUp}
                </AppButton>
                {effectiveMode === 'signIn' && (
                  <Box alignItems="center">
                    <AppText variant="bodySmall" color="secondary">
                      {copy.resetInstructions}
                    </AppText>
                    <AppButton
                      variant="ghost"
                      size="sm"
                      loading={props.isResettingPassword}
                      disabled={disabled}
                      onPress={() => void props.requestPasswordReset()}
                      testID="cloud-auth-forgot-password"
                    >
                      {strings.forgotPassword}
                    </AppButton>
                  </Box>
                )}
              </Stack>
            )}
          </>
        )}
      </Stack>
    </AppCard>
  );
}
