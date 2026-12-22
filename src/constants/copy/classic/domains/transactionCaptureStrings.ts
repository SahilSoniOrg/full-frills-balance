export const transactionCaptureStrings = {
  title: 'Automatic capture',
  description:
    'Set up automatic capture, review incoming messages and transactions that need a category, and choose defaults for future matches.',
  captureHeader: 'Automatic capture',
  captureTitle: 'Capture new transactions',
  captureDescription:
    'Add supported new transactions to this workplace automatically when the account and transaction details are clear. Transactions with uncertain categories go to Uncategorized for review.',
  enableTitle: 'Enable automatic capture?',
  enableMessage:
    'Supported new messages from sources you connect will create journal entries in this workplace. Unknown categories need review. Existing messages stay in the inbox for manual import.',
  enableAction: 'Enable capture',
  cancel: 'Cancel',
  enabledSince: (date: string) => `Capturing supported messages received from ${date}.`,
  disabledHint: 'Automatic capture is off. You can still review and import messages manually.',
  accountSetupHint:
    'Some accounts need an Uncategorized category before their transactions can be captured.',
  accountSetupAction: 'Set up account categories',
  attentionHeader: 'Needs attention',
  reviewPageTitle: 'Transactions to categorize',
  reviewOpenTitle: 'Transactions to categorize',
  reviewLoading: 'Checking for transactions to categorize…',
  reviewCount: (count: number) =>
    count === 1
      ? '1 captured transaction needs a category'
      : `${count} captured transactions need a category`,
  reviewHint:
    'Open a transaction to choose its category, or confirm the categories already assigned below.',
  emptyReview: 'No transactions need a category.',
  matchingHeader: 'Future matching',
  suggestionsTitle: 'Matching suggestions',
  suggestionsOverviewDescription:
    'Review category and name suggestions, then save the defaults you want used for future matches.',
  suggestionsReviewTab: (count?: number) => (count == null ? 'To review' : `To review · ${count}`),
  suggestionsSavedTab: (count?: number) =>
    count == null ? 'Saved defaults' : `Saved defaults · ${count}`,
  suggestionsReviewCardDescription:
    'Check captured examples, then confirm or save a rule for future matches.',
  suggestionsSavedCardDescription:
    'Manage rules for future matches. Pause a merchant or remove a rule.',
  suggestionsHiddenInPrivateMode: 'Suggestions are hidden while Privacy Mode is on.',
  matchingSearchPlaceholder: 'Search merchant, description, category, or account',
  savedDefaultsSearchPlaceholder: 'Search saved rules, merchants, categories, or accounts',
  matchingSearchNoResults: 'No matching suggestions. Try another search.',
  clearSearch: 'Clear search',
  matchingMutationBusy: 'Updating matching suggestions…',
  suggestionsEmptyTitle: 'No suggestions to review',
  suggestionsEmptyDescription:
    'When useful patterns appear in confirmed entries or linked SMS history, they will show up here.',
  savedSuggestionsEmptyTitle: 'No saved defaults yet',
  savedSuggestionsEmptyDescription:
    'Save a category or name suggestion to create a future default. Saved defaults will appear here so you can pause or remove them.',
  privateDescription: 'Captured transaction',
  reviewAction: 'Choose a category',
  suggestedCategory: (name: string) => `Suggested: ${name}`,
  confirmCurrentCategories: (names: string) => `Confirm ${names}`,
  defaultedHeader: 'Confirm automatic categories',
  defaultedGroupDescription: 'A saved category was applied. Confirm each entry individually.',
  defaultedHint:
    'These entries used a saved category. Confirm the ones that look right to inform future suggestions.',
  defaultedReview: 'Category needs review',
  openTransaction: 'Open transaction',
  confirmationUnavailable:
    'These allocations cannot be safely confirmed here. Open the transaction to review them.',
  reviewTransaction: 'Review transaction',
  viewExample: 'View example',
  rememberCategory: 'Use this category for future matches',
  rememberCategoryTitle: 'Use this category automatically?',
  rememberCategoryMessage: (
    category: string,
    merchant: string,
    account: string,
    currency: string,
    kind: string,
  ) =>
    `Future ${currency} ${kind} entries for ${merchant} on ${account} will use ${category}. The rule matches this merchant, account, currency, and type; other spellings remain separate. Existing entries do not change.`,
  rememberCategoryAction: 'Use this category',
  categoryChanged: 'The suggested category or account changed. Review the entry again.',
  existingCategoryDefaultHint:
    'A different category is already saved for this match. Remove it in Saved defaults before saving this suggestion.',
  conflictedCategoryDefaultHint:
    'This match has conflicting saved categories. Resolve the conflict in Saved defaults before saving this suggestion.',
  categoryDefaultConflictError:
    'The saved category changed. Remove or resolve the existing default in Saved defaults before saving this suggestion.',
  categoryDefaultsHeader: 'Category defaults',
  categoryDefaultsHint:
    'Each saved merchant name has its own future-match default. Pausing a name sends its future entries to review.',
  categoryDefaultConflictTitle: 'Choose one category to keep',
  categoryDefaultConflictHint:
    'An account merge brought these saved choices together. No category is applied until you choose one.',
  chooseCategoryDefault: (category: string) => `Keep ${category}`,
  categoryCandidatesHeader: 'Category suggestions',
  categoryCandidatesGroupDescription: 'Based on confirmed captured transactions.',
  categoryCandidatesHint:
    'Save a confirmed category for future matches with the same merchant, account, currency, and transaction type. Existing entries stay unchanged.',
  confirmedCaptureEvidence: 'Confirmed captured transaction',
  unavailableAccount: 'Unavailable account',
  unavailableCategory: 'Unavailable category',
  categorySuggestionUnavailable:
    'This category suggestion is no longer available. Refresh and review it again.',
  categoryScope: (
    merchant: string,
    account: string,
    currency: string,
    kind: string,
    category: string,
  ) =>
    `Evidence suggests ${category}. A saved default applies to future ${currency} ${kind} entries for ${merchant} on ${account}. Matching ignores case; other spellings are separate. Existing entries stay unchanged.`,
  historicalCategoryHeader: 'Suggestions from SMS history',
  historicalCategoryGroupDescription:
    'Past SMS-linked entries suggest a category for future matches.',
  historicalPagesHeader: 'SMS history',
  historicalCategoryPageDescription: 'Review repeated categories from past SMS-linked entries.',
  historicalMixedPageDescription:
    'Review entries where the same merchant used different categories.',
  historicalPageEmpty: 'No repeated SMS history patterns are available.',
  historicalCategoryHint:
    'These categories come from past transactions linked to SMS. Review the matching entries before saving a future default.',
  historicalMixedGroupDescription:
    'More than one category appears in past entries for these merchants.',
  historicalSearchPlaceholder: 'Search merchants, categories, or accounts',
  historicalSearchNoResults: 'No SMS history matches that search.',
  historicalSortBy: 'Sort by',
  historicalSortLatest: 'Latest',
  historicalSortAlphabetical: 'A–Z',
  historicalSortRepeats: 'Most repeats',
  historicalOpenEntries: 'Open matching entries',
  historicalOpenInline: 'Open',
  historicalOpenNEntries: (count: number) =>
    count === 1 ? 'Open 1 entry' : `Open ${count} entries`,
  historicalOpenFilteredEntries: (count: number, category: string) =>
    count === 1 ? `Open 1 ${category} entry` : `Open ${count} ${category} entries`,
  historicalLatestEntry: (date: string) => `Latest entry ${date}`,
  historicalCategoryDetails: (
    journalCount: number,
    sourceCount: number,
    account: string,
    currency: string,
    kind: string,
  ) =>
    `${journalCount === 1 ? '1 past entry' : `${journalCount} past entries`} · ${sourceCount === 1 ? '1 SMS' : `${sourceCount} SMS`} · ${account} · ${currency} ${kind}`,
  historicalCategoryBreakdownSummary: (breakdown: string) =>
    `Different past categories · ${breakdown}`,
  historicalVerdictSuggested: 'Suggested default',
  historicalNoDefaultBadge: 'No default',
  historicalCollapsedMixedMeta: (journalCount: number, categoryCount: number) =>
    `${journalCount} ${journalCount === 1 ? 'entry' : 'entries'} · ${categoryCount} ${categoryCount === 1 ? 'category' : 'categories'}`,
  historicalCollapsedMeta: (
    journalCount: number,
    account: string,
    currency: string,
    kind: string,
  ) =>
    `${journalCount} ${journalCount === 1 ? 'entry' : 'entries'} · ${account} · ${currency} ${kind}`,
  historicalCollapsedMetaPrefix: (journalCount: number) =>
    `${journalCount} ${journalCount === 1 ? 'entry' : 'entries'} · `,
  historicalCollapsedMetaSuffix: (currency: string, kind: string) => ` · ${currency} ${kind}`,
  historicalCategoryScope: (
    merchant: string,
    account: string,
    currency: string,
    kind: string,
    _category: string,
    journalCount: number,
  ) =>
    `All ${journalCount} ${journalCount === 1 ? 'entry agrees' : 'entries agree'}. Applies to future ${currency} ${kind} matches for ${merchant} on ${account}.`,
  historicalCategoryScopeBeforeAccount: (
    merchant: string,
    currency: string,
    kind: string,
    journalCount: number,
  ) =>
    `All ${journalCount} ${journalCount === 1 ? 'entry agrees' : 'entries agree'}. Applies to future ${currency} ${kind} matches for ${merchant} on `,
  historicalAlwaysReviewAllAccounts: 'Always review · all accounts',
  historicalTapBarHint: 'Tap a bar to see that day’s entries',
  historicalSwipeEarlierActivity: 'Swipe for earlier activity',
  historicalNoEntriesThisPeriod: 'No entries here',
  historicalAllEntries: (count: number) => (count === 1 ? 'All 1 entry' : `All ${count} entries`),
  historicalFilteredEntries: (count: number, category: string) =>
    count === 1 ? `1 ${category} entry` : `${count} ${category} entries`,
  historicalShowAll: (count: number) => `Show all ${count}`,
  historicalEvidenceEntries: (journalCount: number, sourceCount: number) =>
    `${journalCount} ${journalCount === 1 ? 'distinct past entry' : 'distinct past entries'} · ${sourceCount} ${sourceCount === 1 ? 'linked SMS message' : 'linked SMS messages'}`,
  historicalEvidenceLoading: 'Loading matching entries…',
  historicalEvidenceError: 'Could not load these entries. Retry or open the full matching list.',
  historicalEvidenceStale:
    'These entries changed or are no longer available. Refresh the suggestions to review current evidence.',
  refreshSuggestions: 'Refresh suggestions',
  historicalEntryOpen: 'Open this transaction',
  historicalTapeDescription: (shown: number, overflow: number) =>
    `${shown} newest entries. Each shows its linked SMS count.${overflow ? ` ${overflow} earlier entries are not shown here.` : ''}`,
  historicalEarlierCount: (count: number) => `+${count} earlier`,
  smsSingular: 'SMS',
  smsPlural: 'SMS',
  historicalCategoryAction: (category: string) => `Use ${category} for future matches`,
  historicalCategoryCompactAction: 'Save default',
  historicalKeepReviewAction: 'Always review',
  pausedMerchantsHeader: 'Always review merchants',
  paused: 'Paused',
  conflicted: 'Needs choice',
  unavailable: 'Unavailable',
  merchantReviewTitle: (merchant: string) => `Always review ${merchant}?`,
  merchantReviewMessage: (merchant: string) =>
    `Category and name matching will pause for ${merchant} across all accounts. Saved defaults are paused, not deleted. Matching ignores case; other spellings remain separate.`,
  merchantReviewPaused:
    'Category and name matching are paused for this merchant across all accounts.',
  historicalMixedHeader: 'Different past categories',
  historicalMixedHint: (count: number) =>
    `${count} merchant groups have different categories in past transactions. No default is suggested; keep these merchants in review and choose a category each time.`,
  historicalMixedBadge: 'No default',
  historicalCategoryBreakdown: 'Past categories',
  rememberHistoricalCategoryTitle: 'Save this category default?',
  rememberHistoricalCategoryAction: 'Save default',
  rememberHistoricalCategoryMessage: (
    category: string,
    merchant: string,
    account: string,
    currency: string,
    kind: string,
    count: number,
    sourceCount: number,
  ) => {
    const entries = count === 1 ? `1 past ${kind} entry` : `${count} past ${kind} entries`;
    const messages =
      sourceCount === 1 ? '1 linked SMS message' : `${sourceCount} linked SMS messages`;
    return `${entries} and ${messages} show ${merchant} on ${account} in ${category}. This default applies to future entries matching the merchant, account, type (${kind}), and currency (${currency}), whether captured from bank messages or email. SMS matchers help recognize the account; this default does not select or change a matcher. Past entries are unchanged. Merchant matching ignores case; other spellings are separate.`;
  },
  descriptionCandidatesHeader: 'Name suggestions',
  descriptionCandidatesGroupDescription: 'Save a name for future matches at the same amount.',
  descriptionCandidatesHint:
    'Save this description for future matches with the same merchant, amount, currency, and transaction type. Existing entries stay unchanged.',
  categoryDefaultDetails: (
    account: string,
    currency: string,
    kind: string,
    paused: boolean,
    available: boolean,
  ) =>
    `${account} · ${currency} · ${kind}${paused ? ' · Paused' : ''}${available ? '' : ' · Unavailable'}`,
  forgetCategory: 'Remove category default',
  descriptionDefaultsHeader: 'Name defaults',
  unknownMerchant: 'Unknown merchant',
  descriptionDefaultDetails: (
    merchant: string,
    amount: string | undefined,
    currency: string | undefined,
    kind: string,
    paused: boolean,
  ) =>
    `${merchant} · ${amount == null ? 'unknown amount' : `exact ${amount}`}${currency ? ` ${currency}` : ''} · ${kind}${paused ? ' · Paused' : ''}`,
  recurringHint: 'This amount has occurred here before. Add a name, or keep this merchant open.',
  keepMerchantOpen: 'Always review this merchant’s transactions',
  allowMerchantSuggestions: 'Resume automatic matching for this merchant',
  rememberName: 'Use this name for future matches',
  forgetName: 'Stop using this name automatically',
  rememberNameTitle: 'Use this name again?',
  rememberNameMessage:
    'Future entries for this merchant at this exact amount, currency, and transaction type will use this name. Other merchant spellings are separate. Existing entries stay unchanged. You can always review the merchant across accounts to pause matching.',
  nameScope: (
    merchant: string,
    amount: string | undefined,
    currency: string,
    kind: string,
    name: string,
  ) =>
    `This name applies to future ${currency} ${kind} entries for ${merchant}${amount == null ? ' at the matching amount' : ` at exactly ${amount}`}. Other amounts and merchant spellings are separate. Existing entries stay unchanged. Proposed name: ${name}.`,
  unknownAmount: 'unknown amount',
  unknownCurrency: 'unknown currency',
  unknownType: 'transaction type',
  rememberNameAction: 'Use this name',
  showMore: 'Show more entries',
  sourcesHeader: 'Message sources',
  inboxTitle: 'Transaction inbox',
  inboxDescription: 'Messages waiting to be imported, duplicates, and messages with import errors.',
  inboxLoadingMore: 'Loading more…',
  inboxScanningOlder: 'Scanning older messages…',
  smsTitle: 'SMS settings',
  smsDescription: 'Manage SMS access, automatic import, and review alerts on this device.',
  shortcutSms: {
    title: 'Bank texts via Shortcuts',
    captureToggleTitle: 'Import from Shortcuts',
    captureToggleDescription:
      'Pause new captures and hold queued texts until you turn import back on.',
    capturePaused: 'Import from Shortcuts is paused.',
    captureUpdateError: 'Could not update Shortcuts import',
    loading: 'Checking setup status…',
    unavailable: 'Couldn’t check Shortcuts status.',
    waiting: 'Waiting for first message.',
    firstReceived: (date: string) => `First message received ${date}.`,
    setupVideoTitle: 'Watch the setup video',
    setupVideoSubtitle: 'Opens YouTube',
    setupVideoError: 'Couldn’t open the setup video.',
    steps: [
      'In Shortcuts, create a Message automation. Choose which messages to forward using Sender or Message Contains.',
      'Add Capture bank alert. For Message, pick the incoming message’s Content on iOS 27 or Shortcut Input on earlier versions. If offered, pass the Sender and set Received at to the message’s original receipt time.',
      'Choose Run Immediately, or turn off Confirm Before Run. Turn on Allow Running When Locked if shown. After your next bank text, open the Transaction inbox to check it.',
    ],
    privacy:
      'The app checks forwarded texts on this device. Eligible transactions can post automatically when automatic capture is enabled for this Workplace. To pause import, turn off Import from Shortcuts.',
    replayHint:
      'Replaying a text without its original receipt time can create a duplicate entry. Check your books and the Transaction inbox before running it again.',
  },
  captureUnavailable: 'Automatic capture is available in the mobile app.',
  loading: 'Loading capture settings and review…',
  loadError: 'Capture settings or review could not be loaded.',
  refreshError: 'Could not refresh suggestions. Showing the last loaded data.',
  updateErrorTitle: 'Capture settings not updated',
  checkingSources: 'Checking message sources…',
  captureSourceRequiredAndroid:
    'Enable automatic SMS import under Message sources to use automatic capture for this workplace. If Gmail capture is available, you can enable that instead.',
  captureSourceRequired:
    'Enable Gmail capture or set up Bank texts via Shortcuts and enable Import from Shortcuts in SMS settings.',
  captureSourceRequiredAndroidWithoutGmail:
    'Enable automatic SMS import under Message sources to use automatic capture for this workplace.',
  captureSourceUnavailableWithoutGmail:
    'Set up Bank texts via Shortcuts and enable Import from Shortcuts in SMS settings. After the first text arrives, you can turn on automatic capture for this Workplace.',
  noAutomaticSourceEnabled: 'No message source is enabled for automatic capture.',
  retry: 'Try again',
  inboxChannelSpoken: 'Spoken',
  inboxChannelEmail: 'Email',
  inboxChannelSms: 'SMS',
  inboxSpokenDraft: 'Spoken Draft',
  inboxUnknownOrigin: 'Unknown Origin',
  inboxActionOpenJournal: 'Open Journal',
  linkedTransactionFallback: 'this journal',
  inboxActionUndoDismiss: 'Undo Dismiss',
  inboxActionCompareDuplicate: 'Compare duplicate',
  inboxActionAttachToJournal: 'Attach to journal',
  inboxActionDetachFromJournal: 'Detach from journal',
  inboxActionImportReview: 'Import / Review',
  inboxActionEditReparse: 'Edit & Re-parse',
  inboxActionSplit: 'Split',
  inboxActionDismiss: 'Dismiss',
  inboxActionViewRaw: 'View Raw',
  inboxActionMore: 'More',
  inboxRawVoiceTitle: 'Raw Voice Transcript',
  inboxRawMessageTitle: 'Raw Message',
  inboxActionErrorTitle: 'Transaction Inbox',
  attachToJournalTitle: 'Attach to journal',
  attachToJournalHint: 'Tap a journal to attach this inbox item. Use filters to narrow the list.',
  attachToJournalConfirmTitle: 'Attach to this journal?',
  attachToJournalConfirmAction: 'Attach',
  attachToJournalConfirmInboxHeading: 'Inbox item',
  attachToJournalConfirmJournalHeading: 'Attach to',
  attachToJournalConfirmMerchantLabel: 'Merchant',
  attachToJournalConfirmAmountLabel: 'Amount',
  attachToJournalConfirmSenderLabel: 'Sender',
  attachToJournalConfirmDateLabel: 'Date',
  attachToJournalConfirmBodyLabel: 'Message',
  attachToJournalConfirmInboxUnavailable: 'Details unavailable for this inbox item.',
  attachToJournalConfirmFooter:
    'This will link the inbox item to the journal. It will not create a new entry.',
  attachToJournalSuccessSms: 'SMS attached to journal',
  attachToJournalSuccessEmail: 'Email attached to journal',
  attachToJournalSuccessVoice: 'Voice details attached to journal',
  attachToJournalErrorTitle: 'Couldn’t attach to journal',
  detachFromJournalConfirmTitle: 'Detach from this journal?',
  detachFromJournalConfirmAction: 'Detach',
  detachFromJournalConfirmJournalHeading: 'Detach from',
  detachFromJournalConfirmFooter:
    'This removes the link only. The journal stays as-is and the inbox item returns to Pending.',
  detachFromJournalSuccessSms: 'SMS detached from journal',
  detachFromJournalSuccessEmail: 'Email detached from journal',
  detachFromJournalSuccessVoice: 'Voice draft detached from journal',
  detachFromJournalErrorTitle: 'Detach from Journal',
} as const;
