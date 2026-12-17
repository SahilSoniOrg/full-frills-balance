import { getActiveCopyTone } from '../copyTone';
import { CLASSIC_SYNC_PROJECTION } from '../classic/domains/syncProjection';
import { FRIENDLY_SYNC_PROJECTION } from '../tones/friendlySyncProjection';

export function syncProjectionCopy() {
  return getActiveCopyTone() === 'classic' ? CLASSIC_SYNC_PROJECTION : FRIENDLY_SYNC_PROJECTION;
}
