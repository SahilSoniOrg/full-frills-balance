import type { AppCopyCatalog, CopyCatalogOverrides } from '../classic/classicCatalog';
import type { CopyOverrides } from '../copyTypes';

type MoneyDomains = Pick<
  CopyCatalogOverrides,
  'accountForm' | 'people' | 'budgetForm' | 'plannedPaymentForm' | 'formPrimitives'
> & {
  ui: CopyOverrides<
    Pick<
      AppCopyCatalog['ui'],
      | 'accounts'
      | 'budget'
      | 'budgetDetailRedesign'
      | 'commitmentsRedesign'
      | 'plannedPayments'
      | 'plannedListRedesign'
      | 'plannedDetailRedesign'
    >
  >;
};

export const FRIENDLY_MONEY_DOMAINS = {
  accountForm: {
    equityCaption: 'Starting & adjustments',
    typeNames: {
      ASSET: 'Money you have',
      LIABILITY: 'Money you owe',
      EQUITY: 'Starting & adjustments',
    },
    repaymentHelp: 'Sets how much is expected to be paid each cycle.',
  },
  people: {
    form: { duplicate: (name: string) => `“${name}” already exists in this Space.` },
    accountCategories: { receivable: 'Owed to you', payable: 'You owe' },
    unlinkAccountMessage: (accountName: string, personName: string) =>
      `Remove “${accountName}” from ${personName}? The account stays in your records; only the link to this person is removed.`,
  },
  budgetForm: {},
  plannedPaymentForm: {
    fxAutomatic:
      'Estimate uses the current rate. The rate available when recorded is used; without one, the payment stays pending.',
    fxManual: 'Review and edit the conversion each time you record. Automatic recording is off.',
    fxLegacy: 'Existing schedule. Choose a mode to use the From account’s currency.',
    reviewDescription: 'Changes apply only to this scheduled date.',
    postPayment: 'Record payment',
    fxManualRecording: 'Manual conversion requires review for each scheduled date',
    automaticDescription:
      'The app records due payments when it starts, after you create or change a schedule, or when you resume a paused schedule. This only updates your records.',
  },
  formPrimitives: {},
  ui: {
    accounts: {
      manageHierarchy: 'Organize accounts',
      types: {
        asset: 'Money you have',
        liability: 'Money you owe',
        equity: 'Starting & adjustments',
      },
      subtypes: {
        RECEIVABLE: 'Owed to you',
        TAX_RECEIVABLE: 'Tax owed to you',
        PAYABLE: 'You owe',
        TAX_PAYABLE: 'Tax you owe',
        OPENING_BALANCE: 'Starting balances',
        NET_WORTH_ADJUSTMENT: 'Balance adjustments',
        TRANSFER_CLEARING: 'Transfers in progress',
      },
      entryCount: (count: number) =>
        `${count.toLocaleString()} ${count === 1 ? 'transaction' : 'transactions'}`,
      balanceClassify: {
        adjustment: 'Balance adjustment',
        emptySuggested: 'No suggested accounts. Try All accounts or Balance adjustment.',
        confirmAdjustmentMessage: (amountLabel: string, editedName: string) =>
          `This will create a balance adjustment of ${amountLabel} for ${editedName} using Balance adjustments.`,
        balanceCorrections: 'Balance adjustments',
      },
      sections: {
        assets: 'Money you have',
        liabilities: 'Money you owe',
        equity: 'Starting & adjustments',
      },
      hierarchy: { hasTransactions: 'Has transactions' },
      archive: {
        systemAccountMessage:
          'The app uses this account automatically. You can archive it, but some actions may still use it.',
      },
      reconciliation: {
        reconciledLabel: (date: string) => `Checked through ${date}`,
        verifiedThroughLabel: 'Checked through',
        notVerifiedLabel: 'Not checked yet',
        verifyHint: 'Check against your bank or statement.',
        verifyAction: 'Check balance',
        alert: {
          title: 'Check balance',
          message:
            'Compare this balance with your bank or statement. Confirm only if it matches through today.',
          successMessage: 'Checked-through date saved.',
          pendingTransactions: (count: number) =>
            `${count} ${count === 1 ? 'transaction is' : 'transactions are'} new since your last check.`,
          guide: 'Confirming saves today as the date you checked through.',
        },
      },
    },
    budget: {
      emptySubtitle: 'Set a comfortable limit for categories such as dining out.',
      activityEmptySubtitle: 'No transactions found for this budget in the selected period.',
      incompleteFxWarning:
        'Some transaction amounts could not be converted because transaction details or a historical exchange rate are unavailable. Budget figures may be incomplete.',
    },
    budgetDetailRedesign: {
      entries: (count: number) => `${count} ${count === 1 ? 'transaction' : 'transactions'}`,
      partialCategoryAmounts:
        'Some transactions could not be converted. Category amounts are incomplete.',
      missingFxEntries: (count: number, currencyCode: string) =>
        `${count} ${currencyCode} ${count === 1 ? 'transaction' : 'transactions'} without a rate · tap to fix`,
    },
    commitmentsRedesign: {
      openPending: 'Open pending transaction',
      missingFx: (count: number, currencies: string) =>
        `${count} ${currencies ? `${currencies} ` : ''}${count === 1 ? 'transaction' : 'transactions'} without a rate`,
    },
    plannedPayments: {
      details: {
        postNowTitle: 'Record planned payment',
        postNowMessage: (date: string, amount: string) =>
          `Add the payment scheduled for ${date} (${amount}) to your records in the app. This does not move money at your bank.`,
        skipTitle: 'Skip scheduled date',
        skipMessage: (date: string) =>
          `Skip the scheduled date ${date} without creating a transaction.`,
        skipConfirm: 'Skip date',
      },
      noUpcomingOccurrence: 'No upcoming scheduled date',
      autoPostLabel:
        'Record automatically on schedule (matching SMS or email can still record when capture is on)',
      nextOccurrence: (date: string) => `Next scheduled date: ${date}`,
    },
    plannedListRedesign: {
      unclassified: (count: number) =>
        `${count} unclassified scheduled ${count === 1 ? 'date' : 'dates'}`,
      autoPost: 'Record automatically',
      recordError: 'Could not record this scheduled date. Try again.',
    },
    plannedDetailRedesign: {
      completedHelp: 'This schedule has ended. Edit its dates to plan more payments.',
      postAnywayConfirm: 'Record',
      notPosted: 'Not recorded yet',
      noHistory: 'No scheduled dates yet.',
      loadEarlier: 'Load earlier transactions',
      autoPost: 'Record automatically',
      resumeExplanation:
        'Resuming restores upcoming scheduled dates. Dates during the pause are skipped.',
      occurrenceReview: (date: string) => `Review scheduled date ${date}`,
    },
  },
} satisfies MoneyDomains;

export const PLAYFUL_MONEY_DOMAINS = {
  ui: {
    accounts: {
      emptyTitle: 'Your accounts start here',
      emptySubtitle: 'Add an account to get going.',
      emptyCategoriesTitle: 'Make room for categories',
      emptyCategoriesSubtitle: 'Add a category to get going.',
    },
    budget: {
      emptyTitle: 'No budgets yet',
      emptySubtitle: 'Give your spending a plan that fits.',
      activityEmptyTitle: 'Nothing here yet',
    },
    budgetDetailRedesign: { nothingSpent: 'Nothing spent yet' },
    plannedPayments: {
      emptyTitle: 'No planned payments yet',
      emptySubtitle: 'Add regular bills and give them a place in your plan.',
    },
    plannedDetailRedesign: { noHistory: 'No scheduled dates yet.' },
  },
} satisfies MoneyDomains;

export const MINIMAL_MONEY_DOMAINS = {
  ...FRIENDLY_MONEY_DOMAINS,
  plannedPaymentForm: {
    ...FRIENDLY_MONEY_DOMAINS.plannedPaymentForm,
    fxAutomatic:
      'Estimate uses the current rate. Recording uses the rate available then; without one, it stays pending.',
    automaticDescription:
      'Records due payments in the app at startup, after you create or change a schedule, or when you resume a paused schedule.',
  },
  accountForm: {
    ...FRIENDLY_MONEY_DOMAINS.accountForm,
    equityCaption: 'Starting',
    typeNames: { ASSET: 'Have', LIABILITY: 'Owe', EQUITY: 'Starting' },
  },
  ui: {
    ...FRIENDLY_MONEY_DOMAINS.ui,
    accounts: {
      ...FRIENDLY_MONEY_DOMAINS.ui.accounts,
      types: { asset: 'Have', liability: 'Owe', equity: 'Starting' },
      sections: { assets: 'Have', liabilities: 'Owe', equity: 'Starting' },
      reconciliation: {
        ...FRIENDLY_MONEY_DOMAINS.ui.accounts.reconciliation,
        reconciledLabel: (date: string) => `Checked ${date}`,
        verifyAction: 'Check',
      },
    },
    budget: {
      ...FRIENDLY_MONEY_DOMAINS.ui.budget,
      emptySubtitle: 'Set a limit for your spending categories.',
    },
    plannedPayments: {
      ...FRIENDLY_MONEY_DOMAINS.ui.plannedPayments,
      noUpcomingOccurrence: 'No upcoming date',
      nextOccurrence: (date: string) => `Next date: ${date}`,
    },
  },
} satisfies MoneyDomains;
