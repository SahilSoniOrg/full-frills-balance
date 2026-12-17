import { classicRecoverySetup } from '../classic/domains/recoverySetup';
import { getActiveCopyTone } from '../copyTone';
import { friendlyRecoverySetup } from '../tones/friendlyRecoverySetup';

export function recoverySetupCopy() {
  return getActiveCopyTone() === 'classic' ? classicRecoverySetup : friendlyRecoverySetup;
}
