import type { CopyCatalogOverrides } from '../classic/classicCatalog';
import { MINIMAL_CAPTURE_ONBOARDING } from './sliceCaptureAndOnboarding';
import { MINIMAL_FLOWS_SETTINGS } from './sliceFlowsAndSettings';
import { MINIMAL_MONEY_DOMAINS } from './sliceMoneyDomains';
import { MINIMAL_NOT_FOUND, MINIMAL_UI_CORE } from './sliceUiCore';

export const MINIMAL_COPY_OVERRIDES: CopyCatalogOverrides = {
  ...MINIMAL_CAPTURE_ONBOARDING,
  accountForm: MINIMAL_MONEY_DOMAINS.accountForm,
  people: MINIMAL_MONEY_DOMAINS.people,
  budgetForm: MINIMAL_MONEY_DOMAINS.budgetForm,
  plannedPaymentForm: MINIMAL_MONEY_DOMAINS.plannedPaymentForm,
  formPrimitives: MINIMAL_MONEY_DOMAINS.formPrimitives,
  notFound: MINIMAL_NOT_FOUND,
  ui: {
    ...MINIMAL_UI_CORE,
    ...MINIMAL_MONEY_DOMAINS.ui,
    ...MINIMAL_FLOWS_SETTINGS,
  },
};
