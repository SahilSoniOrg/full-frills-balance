import { CLOUD_ACCOUNT_STRINGS as strings } from '@/src/constants/copy/domains/cloudAccountStrings';

export const validEmail = (email: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

export function authMessage(error: unknown) {
  if (error && typeof error === 'object' && 'code' in error) {
    switch (error.code) {
      case 'invalid_credentials':
        return strings.invalidCredentials;
      case 'email_not_confirmed':
        return strings.confirmationRequired;
      case 'installation_revoked':
        return strings.installationRevokedError;
      case 'over_request_rate_limit':
      case 'over_email_send_rate_limit':
        return strings.authRateLimited;
    }
  }
  return strings.error;
}
