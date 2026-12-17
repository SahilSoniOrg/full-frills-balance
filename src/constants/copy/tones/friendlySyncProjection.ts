import { CLASSIC_SYNC_PROJECTION } from '../classic/domains/syncProjection';

export const FRIENDLY_SYNC_PROJECTION = {
  ...CLASSIC_SYNC_PROJECTION,
  mixedLocal: 'Some Spaces are only on this device',
  syncPromptTitle: 'Sync this Space',
  syncPromptDescription:
    'This Space is only on this device. Cloud sync keeps it available across devices.',
  syncPromptSuggestion: 'Choose this Space in sync settings.',
};
