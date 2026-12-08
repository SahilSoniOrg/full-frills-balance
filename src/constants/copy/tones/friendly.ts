import type { CopyCatalogOverrides } from '../classic/classicCatalog';
import { FRIENDLY_CLOUD_ACCOUNT_STRINGS } from './friendlyCloudAccount';
import { FRIENDLY_SYNC_CONFLICTS_STRINGS } from './friendlySyncConflicts';
import { FRIENDLY_CAPTURE_ONBOARDING } from './sliceCaptureAndOnboarding';
import { FRIENDLY_FLOWS_SETTINGS } from './sliceFlowsAndSettings';
import { FRIENDLY_MONEY_DOMAINS } from './sliceMoneyDomains';
import { FRIENDLY_NOT_FOUND, FRIENDLY_UI_CORE } from './sliceUiCore';

export const FRIENDLY_COPY_OVERRIDES: CopyCatalogOverrides = {
  ...FRIENDLY_CAPTURE_ONBOARDING,
  cloudAccount: FRIENDLY_CLOUD_ACCOUNT_STRINGS,
  syncConflicts: FRIENDLY_SYNC_CONFLICTS_STRINGS,
  accountForm: FRIENDLY_MONEY_DOMAINS.accountForm,
  people: FRIENDLY_MONEY_DOMAINS.people,
  budgetForm: FRIENDLY_MONEY_DOMAINS.budgetForm,
  plannedPaymentForm: FRIENDLY_MONEY_DOMAINS.plannedPaymentForm,
  formPrimitives: FRIENDLY_MONEY_DOMAINS.formPrimitives,
  notFound: FRIENDLY_NOT_FOUND,
  ui: {
    ...FRIENDLY_UI_CORE,
    ...FRIENDLY_MONEY_DOMAINS.ui,
    ...FRIENDLY_FLOWS_SETTINGS,
  },
};
