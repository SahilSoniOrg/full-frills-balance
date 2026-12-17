export const classicRecoverySetup = {
  openCloud: 'Open a cloud Space',
  closeCloud: 'Close cloud and choose another option',
  startFresh: 'Start a fresh Space',
  switchAccount: 'Use another account',
  accountChanged: 'The cloud account changed. Refresh the Space list and try again.',
  signedInAs: (identity: string) => `Signed in as ${identity}`,
  restoreBy: (deadline: string) => `Restore by ${deadline}`,
  deadlinePassed: 'The recovery deadline has passed.',
  resettingPasswordFor: (identity: string) => `Resetting password for ${identity}`,
  passwordRule: 'Use at least 6 characters.',
  requestLink: 'Request a new link',
  resetInstructions:
    'Open the newest reset link on the same device and in the same browser where you requested it.',
  resetSent: (email: string) =>
    `If an account exists for ${email}, a reset link has been sent. Open the newest link on this device and in this browser.`,
  invalidLink:
    'This link is invalid, expired, or from an older reset flow. Request a new link and open the newest email on this device and in this browser.',
  accountOptional:
    'A cloud account is optional. Your data stays on this device until you explicitly choose a Workplace to upload.',
  confirmationTitle: 'Confirm your email',
  confirmationBody: (email: string) =>
    `Check ${email} for a confirmation link, then return here to sign in.`,
  confirmationResent: (email: string) =>
    `Confirmation email requested for ${email}. Check your inbox.`,
  resendConfirmation: 'Resend confirmation email',
  changeEmail: 'Change email',
  confirmedSignIn: 'I confirmed my email',

  cancel: 'Cancel',
  recoveryChanged: 'Your account changed. Request a new reset link.',
  recoveryFailed: 'Could not update your password. Request a new link and try again.',
};
