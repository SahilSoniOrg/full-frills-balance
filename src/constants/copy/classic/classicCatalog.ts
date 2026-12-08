import { CLASSIC_UI_STRINGS } from './classicUiStrings';
import { accountFormStrings } from './domains/accountFormStrings';
import { accountMatcherStrings } from './domains/accountMatcherStrings';
import { budgetFormStrings } from './domains/budgetFormStrings';
import { CLOUD_ACCOUNT_STRINGS } from './domains/cloudAccountStrings';
import { formPrimitivesStrings } from './domains/formPrimitivesStrings';
import { gmailCaptureStrings } from './domains/gmailCaptureStrings';
import { NOT_FOUND_STRINGS } from './domains/notFoundStrings';
import { ONBOARDING_STRINGS } from './domains/onboardingStrings';
import { peopleStrings } from './domains/peopleStrings';
import { plannedPaymentFormStrings } from './domains/plannedPaymentFormStrings';
import { PRIVACY_NOTICE_STRINGS } from './domains/privacyNoticeStrings';
import { SYNC_CONFLICTS_STRINGS } from './domains/syncConflictsStrings';
import { transactionCaptureStrings } from './domains/transactionCaptureStrings';
import type { CopyOverrides, WidenedCopy } from '../copyTypes';

export const CLASSIC_COPY_CATALOG = {
  ui: CLASSIC_UI_STRINGS,
  onboarding: ONBOARDING_STRINGS,
  accountForm: accountFormStrings,
  accountMatcher: accountMatcherStrings,
  budgetForm: budgetFormStrings,
  cloudAccount: CLOUD_ACCOUNT_STRINGS,
  formPrimitives: formPrimitivesStrings,
  gmailCapture: gmailCaptureStrings,
  notFound: NOT_FOUND_STRINGS,
  people: peopleStrings,
  plannedPaymentForm: plannedPaymentFormStrings,
  privacyNotice: PRIVACY_NOTICE_STRINGS,
  syncConflicts: SYNC_CONFLICTS_STRINGS,
  transactionCapture: transactionCaptureStrings,
} as const;

export type AppCopyCatalog = WidenedCopy<typeof CLASSIC_COPY_CATALOG>;
export type UiStringsCatalog = AppCopyCatalog['ui'];
export type CopyCatalogOverrides = CopyOverrides<AppCopyCatalog>;

type PlayfulUiOverrides = CopyOverrides<
  Omit<
    AppCopyCatalog['ui'],
    | 'alerts'
    | 'validation'
    | 'reportsV2'
    | 'update'
    | 'formats'
    | 'common'
    | 'accounts'
    | 'settings'
    | 'transactionFlow'
  > & {
    common: Omit<AppCopyCatalog['ui']['common'], 'incompleteFx'>;
    accounts: Omit<
      AppCopyCatalog['ui']['accounts'],
      'balanceClassify' | 'reconciliation' | 'archive'
    >;
    settings: Omit<
      AppCopyCatalog['ui']['settings'],
      'workplaceManagement' | 'danger' | 'maintenance' | 'smsAlerts' | 'maintenanceDialogs'
    >;
    transactionFlow: Omit<AppCopyCatalog['ui']['transactionFlow'], 'validation'> & {
      splitEntry: Omit<AppCopyCatalog['ui']['transactionFlow']['splitEntry'], 'validation'>;
    };
  }
>;

/** Playful cannot override neutral/safety surfaces: errors, validation, FX warnings, destructive dialogs, legal/Gmail text, or cloud sync copy. */
export type PlayfulCopyOverrides = Omit<
  CopyCatalogOverrides,
  'ui' | 'privacyNotice' | 'gmailCapture' | 'cloudAccount' | 'syncConflicts'
> & {
  ui?: PlayfulUiOverrides;
};
