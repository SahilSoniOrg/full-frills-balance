import { classicRecoverySetup } from '../classic/domains/recoverySetup';

export const friendlyRecoverySetup: typeof classicRecoverySetup = {
  ...classicRecoverySetup,
  closeCloud: 'Close cloud and explore other options',
  passwordRule: 'Choose at least 6 characters.',
  accountOptional:
    'Your cloud account is optional. Your data stays here until you choose a Workplace to upload.',
  resetInstructions:
    'Use the newest reset link on the same device and browser where you asked for it.',
  resetSent: (email: string) =>
    `If ${email} has an account, a reset link is on its way. Open the newest link on this device and in this browser.`,
  invalidLink:
    'This link may be old or expired. Ask for a new one, then open the newest email on this device and in this browser.',
};
