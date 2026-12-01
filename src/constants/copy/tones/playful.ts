import type { PlayfulCopyOverrides } from '../classic/classicCatalog';
import { PLAYFUL_CAPTURE_ONBOARDING } from './sliceCaptureAndOnboarding';
import { PLAYFUL_FLOWS_SETTINGS } from './sliceFlowsAndSettings';
import { PLAYFUL_MONEY_DOMAINS } from './sliceMoneyDomains';
import { PLAYFUL_NOT_FOUND, PLAYFUL_UI_CORE } from './sliceUiCore';

export const PLAYFUL_COPY_OVERRIDES: PlayfulCopyOverrides = {
  ...PLAYFUL_CAPTURE_ONBOARDING,
  notFound: PLAYFUL_NOT_FOUND,
  ui: {
    ...PLAYFUL_UI_CORE,
    ...PLAYFUL_MONEY_DOMAINS.ui,
    ...PLAYFUL_FLOWS_SETTINGS,
  },
};
