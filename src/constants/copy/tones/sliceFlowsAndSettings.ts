import type { AppCopyCatalog } from '../classic/classicCatalog';
import type { CopyOverrides } from '../copyTypes';

type FlowsAndSettings = Pick<
  AppCopyCatalog['ui'],
  | 'transactionFlow'
  | 'journalEntryModesHelp'
  | 'advancedModeExplanation'
  | 'advancedEntry'
  | 'journalDetails'
  | 'settings'
  | 'audit'
  | 'maintenance'
>;

export const FRIENDLY_FLOWS_SETTINGS = {
  transactionFlow: {
    postJournal: 'Save transaction',
    postBulk: (count: number) => `Save ${count} transaction${count === 1 ? '' : 's'}`,
    bulkSaving: 'Saving transactions…',
    headers: {
      edit: 'Edit transaction',
      copy: 'Copy transaction',
      new: 'New transaction',
      default: 'New transaction',
    },
    banners: { editing: 'Editing this transaction', copying: 'Copying this transaction' },
    bulkEntryMaxRows: (max: number) => `Maximum ${max} transactions at a time.`,
    validation: {
      missingAllocationAccount: 'Choose an account for each split.',
      invalidAllocationAmount: 'Each split needs an amount greater than zero.',
      allocationSumMismatch: 'Split amounts must add up to the total.',
      tooFewLines: 'Add at least two lines.',
      missingAccount: 'Choose an account for every line.',
      duplicateLine: 'Each line must be unique.',
      missingDebit: 'Add a line under To before saving.',
      missingCredit: 'Add a line under From before saving.',
      unbalanced: 'Make sure the totals match before saving.',
    },
    splitEntry: {
      title: 'Split transaction',
      remainingZero: 'Fully split',
      remainingPositive: (amount: string) => `${amount} left to split`,
      remainingNegative: (amount: string) => `${amount} over the total`,
    },
  },
  advancedEntry: {
    descriptionPlaceholder: 'What is this transaction for?',
    intro: 'Add each account in this transaction. To must add up to From before you save.',
    createJournal: 'Save transaction',
    updateJournal: 'Save changes',
  },
  journalDetails: {
    title: 'Transaction details',
    edit: 'Edit transaction',
    delete: 'Delete transaction',
    statuses: { POSTED: 'Recorded' },
    accountTypes: {
      ASSET: 'Money you have',
      LIABILITY: 'Money you owe',
      EQUITY: 'Starting & adjustments',
    },
    entries: (count: number) => `${count} line${count === 1 ? '' : 's'}`,
    afterJournal: 'After this transaction',
    credits: 'Credit total',
    debits: 'Debit total',
    plannedOut: (amount: string, account: string) =>
      `Not recorded yet. Recording adds ${amount} out of ${account} to your records in the app. It does not move money at your bank.`,
    plannedIn: (amount: string, account: string) =>
      `Not recorded yet. Recording adds ${amount} into ${account} to your records in the app. It does not move money at your bank.`,
    plannedSplit:
      'Not recorded yet. Recording adds the lines below to your records in the app. It does not move money at your bank.',
    post: 'Record now',
    accounting: 'Transaction lines',
    unbalanced: 'Totals don’t match',
    incompleteBudget: 'Remaining unavailable · some lines could not be valued',
    occurrence: 'Scheduled date',
    noNextOccurrence: 'No further scheduled date',
    autoPost: 'record automatically',
    manualPost: 'record manually',
    autoPosted: 'Recorded automatically',
    fullLog: 'Change history',
    journalNumber: 'Transaction no.',
    copied: 'Transaction ID copied',
    copyFailed: 'Could not copy the transaction ID',
    field: { transactions: 'Lines' },
    events: {
      'journal.sms_auto_posted': 'Recorded automatically from SMS',
      'journal.posted': 'Recorded',
    },
  },
  settings: {
    hub: {
      currentWorkplaceDescription: 'Current space · Currency, Safe to Spend, and records',
      dataManagementDescription: 'Back up, restore, share, and review space data',
      maintenanceDescription: 'Check records, erase deleted items, or reset the app',
    },
    workplacePicker: {
      title: 'Choose a space',
      subtitle: 'Choose which records to open.',
      available: 'Available spaces',
      recoveryTitle: 'No spaces available',
      recoverySubtitle:
        'Create a space or restore a backup. Your existing records will stay on this device.',
      missingId: 'Missing space ID',
      openThis: 'Open this space',
      create: 'Create space',
      createSubtitle: 'Set up new records',
      import: 'Restore from backup',
      importSubtitle: 'Restore records from a backup',
      opening: 'Opening space…',
      switching: 'Switching space…',
      loadError: 'Could not load your spaces',
      editorTitle: 'Edit space',
      editorNameLabel: 'Name',
      editorIconLabel: 'Icon',
      editorChangeIconLabel: 'Change space icon',
      editorChangeIcon: 'Change icon',
    },
    widgetWorkplacePrompt: {
      title: 'Switch space?',
      unavailableTitle: 'Widget space unavailable',
      unavailableMessage: (currentWorkplace: string) =>
        `The space linked to this widget is no longer available on this device. Continue in ${currentWorkplace}?`,
    },
    workplaceManagement: {
      deleteTitle: 'Delete space?',
      deleteMessage: (name: string, isLast: boolean) => {
        const details = [
          `This permanently deletes “${name}” and all its records, including accounts, transactions, budgets, planned payments, and change history.`,
          'Create a backup of this space first if you want to restore its records later.',
        ].join(' ');
        return isLast
          ? `${details} This is your only space, so you will return to space setup.`
          : details;
      },
      deleteConfirm: 'Delete space',
    },
    sections: { workplace: 'Space settings' },
    appearance: {
      themeDesc: 'Choose your app colors',
      typographyDesc: 'Choose the fonts used throughout the app',
      themes: {
        'deep-space': { desc: 'Mint on a dark background' },
        'gold-obsidian': { desc: 'Gold on a dark background' },
        ivy: { desc: 'Purple on a light background' },
        editorial: { desc: 'Warm, muted colors' },
      },
      serifSans: { desc: 'A serif heading with a clean body font' },
      modernGeometric: { desc: 'A clean, geometric font' },
      classicSerif: { desc: 'A readable serif with a clean body font' },
    },
    hubSections: {
      workplaces: 'Spaces',
      currentWorkplaceTitle: 'Current space',
      currentWorkplaceDesc: 'Rename this space or change its icon',
      deleteWorkplaceTitle: 'Delete space',
      deleteWorkplaceDesc: 'Permanently delete this space and its records',
    },
    maintenanceDialogs: {
      integrityCompleteTitle: 'Check complete',
      integrityFailed: 'Check failed',
      balanceAuditAllGoodTitle: 'All transactions balance',
      balanceAuditAllGoodMessage: (checked: number) =>
        `Checked ${checked} recorded transactions. Debit and credit totals match in each one.`,
      balanceAuditFoundTitle: 'Transactions need attention',
      balanceAuditFoundMessage: (unbalanced: number, checked: number) =>
        `${unbalanced} of ${checked} recorded transactions need review. Check their amounts and exchange rates.`,
      cleanupTitle: 'Erase deleted items?',
      cleanupMessage:
        'This permanently erases synced items marked as deleted, including transactions, lines, and accounts. Unsynced deletions are kept for sync. This cannot be undone. Continue?',
      cleanupConfirm: 'Erase deleted items',
      cleanupCompleteTitle: 'Deleted items erased',
      cleanupCompleteMessage: (count: number) => `Permanently erased ${count} synced records.`,
      cleanupFailed: (msg: string) => `Could not erase deleted items: ${msg}`,
      seedMockTitle: 'Set up demo space?',
      seedMockMessage:
        'This creates a separate demo space with sample data and switches to it. Your existing spaces and data will stay unchanged. Continue?',
      seedMockInit: 'Setting up demo space…',
      seedMockFailed: (msg: string) => `Could not set up demo space: ${msg}`,
    },
    data: {
      exportingWait: 'Preparing your backup…',
      exportingHint: 'This may take a moment for large records.',
      importDesc: 'Restore your records from a saved file',
      auditDesc: 'See changes made to your records.',
      auditBtn: 'Change history',
    },
    maintenance: {
      integrityDesc: 'Check your records for mismatches and repair them.',
      integrityBtn: 'Check & repair records',
      integrityTitle: 'Checking records',
      balanceAuditDesc:
        'Find recorded transactions that don’t balance or have missing information, such as exchange rates.',
      balanceAuditBtn: 'Find mismatched transactions',
      seedMockDesc:
        'Explore a sample space with realistic accounts and bills. Your records stay unchanged.',
      seedMockBtn: 'Try demo space',
      seedMockTitle: 'Setting up demo space',
      seedMockWait: 'Setting up sample records…',
      seedMockHint: 'Your existing spaces will not be affected.',
    },
    danger: {
      cleanupDesc:
        'Permanently erase synced items marked as deleted. Unsynced deletions are kept for sync.',
      cleanupBtn: 'Erase deleted items',
      resetDesc: 'Permanently erase all records and start fresh. This cannot be undone.',
    },
    personalization: {
      smsAutomationFooter:
        'Device SMS listening is separate from this space’s automatic capture setting.',
    },
    importIntro: 'Choose a file to restore into a new space.',
    importNote: 'Restore creates a new space. Existing spaces are not changed.',
    notifications: {
      description:
        'Choose when to be reminded to record recent transactions and keep Safe to Spend current. Applies across spaces.',
      testBody: 'Set your reminder schedule in Settings to keep your records up to date.',
    },
  },
  audit: {
    logTitle: 'Change history',
    filters: {
      journal: 'Transactions',
      transaction: 'Lines',
      account_matcher: 'Message rules',
      workplace: 'Spaces',
      workplace_settings: 'Space settings',
      open_item: 'Amounts owed',
      settlement_allocation: 'Payment allocations',
    },
    exportingHistory: 'Preparing change history archive…',
    exportHistoryComplete: 'Change history archive is ready',
    exportHistoryFailed: 'Could not export change history',
    transactionsLabel: 'lines:',
    entityLabels: {
      journal: 'Transaction',
      transaction: 'Line',
      account_matcher: 'Message rule',
      workplace: 'Space',
      workplace_settings: 'Space setting',
      open_item: 'Amount owed',
      settlement_allocation: 'Payment allocation',
    },
    fieldLabels: {
      transactionCount: 'Number of lines',
      nextOccurrence: 'Next scheduled date',
      isAutoPost: 'Record automatically',
      parsedAmount: 'Amount read',
      parsedCurrencyCode: 'Currency read',
      parseStatus: 'Reading status',
      parseConfidence: 'Reading confidence',
      parseReason: 'Reading reason',
      linkedJournalId: 'Linked transaction',
      restoredHistoryEntries: 'Restored history changes',
      accountMatcherSuppressions: 'Suppressed transaction rules',
    },
    eventLabels: {
      'account.reconciled': 'Balance checked',
      'journal.posted': 'Recorded',
      'journal.planned_payment_skipped': 'Scheduled date skipped',
      'journal.opening_balance_created': 'Starting balance recorded',
      'transaction.create': 'Line created',
      'transaction.update': 'Line updated',
      'transaction.delete': 'Line deleted',
      'transaction_inbox_record.linked': 'Linked to transaction',
    },
    errors: {
      loadFailed: 'Could not load change history.',
      notFound: (id: string) => `No change found for ${id}`,
    },
  },
  maintenance: {
    seedMockComplete: 'Demo space ready',
    seedMockDesc: 'A separate demo space was created with sample data.',
    stats: { journals: 'Transactions', transactions: 'Lines', auditLogs: 'Change history' },
  },
} satisfies CopyOverrides<FlowsAndSettings>;

export const PLAYFUL_FLOWS_SETTINGS = {
  audit: {
    emptyLogs: 'No recorded changes yet',
    emptyFilteredLogs: 'No changes match this filter',
    filters: { workplace_settings: 'Space settings' },
    entityLabels: { workplace_settings: 'Space setting' },
    fieldLabels: { accountMatcherSuppressions: 'Suppressed transaction rules' },
  },
  settings: { workplacePicker: { createSubtitle: 'Make a little room for new records' } },
} satisfies CopyOverrides<FlowsAndSettings>;

export const MINIMAL_FLOWS_SETTINGS = {
  transactionFlow: {
    headers: {
      edit: 'Edit transaction',
      copy: 'Copy transaction',
      new: 'New transaction',
      default: 'New transaction',
    },
    banners: { editing: 'Editing transaction', copying: 'Copying transaction' },
    validation: {
      tooFewLines: 'Add two or more lines.',
      missingAccount: 'Choose an account for each line.',
      unbalanced: 'Make the totals match before saving.',
    },
    splitEntry: { remainingZero: 'Fully split' },
  },
  advancedEntry: {
    descriptionPlaceholder: 'What is this for?',
    intro: 'Add each account. To must equal From before saving.',
  },
  journalDetails: {
    title: 'Transaction',
    accountTypes: { ASSET: 'Have', LIABILITY: 'Owe', EQUITY: 'Starting' },
    afterJournal: 'After transaction',
    occurrence: 'Scheduled date',
    noNextOccurrence: 'No next date',
    autoPost: 'record automatically',
    manualPost: 'record manually',
    unbalanced: 'Totals don’t match',
  },
  settings: {
    workplacePicker: {
      subtitle: 'Choose records to open.',
      createSubtitle: 'Set up records',
      importSubtitle: 'Restore a backup',
    },
    appearance: {
      themeTitle: 'Theme',
      themeDesc: 'Choose colors',
      typographyTitle: 'Fonts',
      typographyDesc: 'Choose fonts',
    },
    data: { auditDesc: 'Changes to your records.' },
    maintenance: { integrityBtn: 'Check & repair', balanceAuditBtn: 'Find mismatches' },
  },
  audit: {
    emptyLogs: 'No changes yet',
    emptyFilteredLogs: 'No matching changes',
    exportingHistory: 'Preparing history…',
    filters: { workplace_settings: 'Space settings' },
    entityLabels: { workplace_settings: 'Settings change' },
    fieldLabels: { accountMatcherSuppressions: 'Rule exclusions' },
  },
  maintenance: { seedMockComplete: 'Demo space ready' },
} satisfies CopyOverrides<FlowsAndSettings>;
