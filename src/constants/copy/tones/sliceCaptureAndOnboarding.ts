import { privacySyncNotice } from '../classic/domains/privacyNoticeStrings';
import type { CopyCatalogOverrides, PlayfulCopyOverrides } from '../classic/classicCatalog';

export const FRIENDLY_CAPTURE_ONBOARDING = {
  onboarding: {
    clarityDefinition:
      'Safe to Spend is the lower of your cash today and the lowest projected cash balance, with a minimum of zero.',
    safeToSpend: 'Safe to Spend',
    clarityZero: 'Safe to Spend is zero',
    progressIdentity: 'Space details',
    projectedRoom: 'Cash left at the end of the forecast',
    dependentAccountRequired: 'Add a spendable account or leave these items for later.',
    deferredSectionsNotice: (sections: string) =>
      `Excluded from this setup: ${sections}. Included items will be saved.`,
    publishFinalization: 'Your records are saved. Setup could not finish; try again.',
    estimateIncomplete: 'Based on the valid details included so far.',
    clarityFooter:
      'Income counts on the day you expect it. Cash can run short before you get paid, even if you end the forecast with money left.',
    resumeSessionBody: 'Your progress and unfinished details are saved on this device.',
    publishMissingAccount: 'Add a spendable account or leave the related items for later.',
    publishAmbiguous:
      'An earlier save may have created part of this space. Your setup is preserved for recovery.',
    publishIncomplete: 'The saved space needs recovery. Your setup is preserved.',
    publishFailed: 'Could not save setup. Your setup is preserved; try again.',
    accountRepairMessage: 'Add a spendable account, or leave the affected items for later.',
    leaveForLater: 'Leave these items for later',
  },
  transactionCapture: {
    captureDescription:
      'Add supported new transactions to this space automatically when the account and transaction details are clear. Transactions with uncertain categories go to Uncategorized for review.',
    enableMessage:
      'Supported new messages from sources you connect will create transactions in this space. Unknown categories need review. Existing messages stay in the inbox for manual import.',
    suggestionsEmptyDescription:
      'When useful patterns appear in confirmed transactions or linked SMS history, they will show up here.',
    defaultedGroupDescription:
      'A saved category was applied. Confirm each transaction individually.',
    defaultedHint:
      'These transactions used a saved category. Confirm the ones that look right to inform future suggestions.',
    rememberCategoryMessage: (
      category: string,
      merchant: string,
      account: string,
      currency: string,
      kind: string,
    ) =>
      `Future ${currency} ${kind} transactions for ${merchant} on ${account} will use ${category}. The rule matches this merchant, account, currency, and type; other spellings remain separate. Existing transactions do not change.`,
    categoryChanged: 'The suggested category or account changed. Review the transaction again.',
    categoryDefaultsHint:
      'Each saved merchant name has its own future-match default. Pausing a name sends its future transactions to review.',
    categoryCandidatesHint:
      'Save a confirmed category for future matches with the same merchant, account, currency, and transaction type. Existing transactions stay unchanged.',
    categoryScope: (
      merchant: string,
      account: string,
      currency: string,
      kind: string,
      category: string,
    ) =>
      `Evidence suggests ${category}. A saved default applies to future ${currency} ${kind} transactions for ${merchant} on ${account}. Matching ignores case; other spellings are separate. Existing transactions stay unchanged.`,
    historicalCategoryGroupDescription:
      'Past SMS-linked transactions suggest a category for future matches.',
    historicalCategoryPageDescription:
      'Review repeated categories from past SMS-linked transactions.',
    historicalMixedPageDescription:
      'Review transactions where the same merchant used different categories.',
    historicalCategoryHint:
      'These categories come from past transactions linked to SMS. Review the matching transactions before saving a future default.',
    historicalMixedGroupDescription:
      'More than one category appears in past transactions for these merchants.',
    historicalOpenEntries: 'Open matching transactions',
    historicalOpenNEntries: (count: number) =>
      count === 1 ? 'Open 1 transaction' : `Open ${count} transactions`,
    historicalOpenFilteredEntries: (count: number, category: string) =>
      count === 1 ? `Open 1 ${category} transaction` : `Open ${count} ${category} transactions`,
    historicalLatestEntry: (date: string) => `Latest transaction ${date}`,
    historicalCategoryDetails: (
      journalCount: number,
      sourceCount: number,
      account: string,
      currency: string,
      kind: string,
    ) =>
      `${journalCount === 1 ? '1 past transaction' : `${journalCount} past transactions`} · ${sourceCount === 1 ? '1 SMS' : `${sourceCount} SMS`} · ${account} · ${currency} ${kind}`,
    historicalCollapsedMixedMeta: (journalCount: number, categoryCount: number) =>
      `${journalCount} ${journalCount === 1 ? 'transaction' : 'transactions'} · ${categoryCount} ${categoryCount === 1 ? 'category' : 'categories'}`,
    historicalCollapsedMeta: (
      journalCount: number,
      account: string,
      currency: string,
      kind: string,
    ) =>
      `${journalCount} ${journalCount === 1 ? 'transaction' : 'transactions'} · ${account} · ${currency} ${kind}`,
    historicalCollapsedMetaPrefix: (journalCount: number) =>
      `${journalCount} ${journalCount === 1 ? 'transaction' : 'transactions'} · `,
    historicalCategoryScope: (
      merchant: string,
      account: string,
      currency: string,
      kind: string,
      _category: string,
      journalCount: number,
    ) =>
      `All ${journalCount} ${journalCount === 1 ? 'transaction agrees' : 'transactions agree'}. Applies to future ${currency} ${kind} matches for ${merchant} on ${account}.`,
    historicalCategoryScopeBeforeAccount: (
      merchant: string,
      currency: string,
      kind: string,
      journalCount: number,
    ) =>
      `All ${journalCount} ${journalCount === 1 ? 'transaction agrees' : 'transactions agree'}. Applies to future ${currency} ${kind} matches for ${merchant} on `,
    historicalTapBarHint: 'Tap a bar to see that day’s transactions',
    historicalNoEntriesThisPeriod: 'No transactions here',
    historicalAllEntries: (count: number) =>
      count === 1 ? 'All 1 transaction' : `All ${count} transactions`,
    historicalFilteredEntries: (count: number, category: string) =>
      count === 1 ? `1 ${category} transaction` : `${count} ${category} transactions`,
    historicalEvidenceEntries: (journalCount: number, sourceCount: number) =>
      `${journalCount} ${journalCount === 1 ? 'distinct past transaction' : 'distinct past transactions'} · ${sourceCount} ${sourceCount === 1 ? 'linked SMS message' : 'linked SMS messages'}`,
    historicalEvidenceLoading: 'Loading matching transactions…',
    historicalEvidenceError:
      'Could not load these transactions. Retry or open the full matching list.',
    historicalEvidenceStale:
      'These transactions changed or are no longer available. Refresh the suggestions to review current evidence.',
    historicalTapeDescription: (shown: number, overflow: number) =>
      `${shown} newest transactions. Each shows its linked SMS count.${overflow ? ` ${overflow} earlier transactions are not shown here.` : ''}`,
    rememberHistoricalCategoryMessage: (
      category: string,
      merchant: string,
      account: string,
      currency: string,
      kind: string,
      count: number,
      sourceCount: number,
    ) => {
      const entries =
        count === 1 ? `1 past ${kind} transaction` : `${count} past ${kind} transactions`;
      const messages =
        sourceCount === 1 ? '1 linked SMS message' : `${sourceCount} linked SMS messages`;
      return `${entries} and ${messages} show ${merchant} on ${account} in ${category}. This default applies to future transactions matching the merchant, account, type (${kind}), and currency (${currency}), whether captured from bank messages or email. SMS message rules help recognize the account; this default does not select or change a message rule. Past transactions are unchanged. Merchant matching ignores case; other spellings are separate.`;
    },
    descriptionCandidatesHint:
      'Save this description for future matches with the same merchant, amount, currency, and transaction type. Existing transactions stay unchanged.',
    rememberNameMessage:
      'Future transactions for this merchant at this exact amount, currency, and transaction type will use this name. Other merchant spellings are separate. Existing transactions stay unchanged. You can always review the merchant across accounts to pause matching.',
    nameScope: (
      merchant: string,
      amount: string | undefined,
      currency: string,
      kind: string,
      name: string,
    ) =>
      `This name applies to future ${currency} ${kind} transactions for ${merchant}${amount == null ? ' at the matching amount' : ` at exactly ${amount}`}. Other amounts and merchant spellings are separate. Existing transactions stay unchanged. Proposed name: ${name}.`,
    showMore: 'Show more transactions',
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
        'The app checks forwarded texts on this device. Eligible transactions can be recorded automatically when automatic capture is enabled for this Space. To pause import, turn off Import from Shortcuts.',
      replayHint:
        'Replaying a text without its original receipt time can create a duplicate transaction. Check your records and the Transaction inbox before running it again.',
    },
    captureSourceRequiredAndroid:
      'Enable automatic SMS import under Message sources to use automatic capture for this space. If Gmail capture is available, you can enable that instead.',
    captureSourceRequiredAndroidWithoutGmail:
      'Enable automatic SMS import under Message sources to use automatic capture for this space.',
    captureSourceUnavailableWithoutGmail:
      'Set up Bank texts via Shortcuts and enable Import from Shortcuts in SMS settings. After the first text arrives, you can turn on automatic capture for this Space.',
    inboxActionOpenJournal: 'Open Transaction',
    linkedTransactionFallback: 'this transaction',
    inboxActionAttachToJournal: 'Attach to transaction',
    inboxActionDetachFromJournal: 'Detach from transaction',
    inboxActionEditReparse: 'Edit & Read again',
    inboxActionViewRaw: 'See original',
    inboxRawVoiceTitle: 'Original voice transcript',
    inboxRawMessageTitle: 'Original message',
    attachToJournalTitle: 'Attach to transaction',
    attachToJournalHint:
      'Tap a transaction to attach this inbox item. Use filters to narrow the list.',
    attachToJournalConfirmTitle: 'Attach to this transaction?',
    attachToJournalConfirmFooter:
      'This will link the inbox item to the transaction. It will not create a new transaction.',
    attachToJournalSuccessSms: 'SMS attached to transaction',
    attachToJournalSuccessEmail: 'Email attached to transaction',
    attachToJournalSuccessVoice: 'Voice details attached to transaction',
    attachToJournalErrorTitle: 'Couldn’t attach to transaction',
    detachFromJournalConfirmTitle: 'Detach from this transaction?',
    detachFromJournalConfirmFooter:
      'This removes the link only. The transaction stays as-is and the inbox item returns to Pending.',
    detachFromJournalSuccessSms: 'SMS detached from transaction',
    detachFromJournalSuccessEmail: 'Email detached from transaction',
    detachFromJournalSuccessVoice: 'Voice draft detached from transaction',
    detachFromJournalErrorTitle: 'Detach from Transaction',
  },
  accountMatcher: {
    addMatcher: 'Add message rule',
    emptyHint: 'Add a message rule or choose a message to get started.',
    importConflictUnconfirmed:
      'The account could not be confirmed. Choose the accounts for this transaction.',
    activeMatchers: 'Saved message rules',
    advancedConditions: 'Edit phrases or custom pattern',
    matchedSmsSummary: (messages: number, journals: number) =>
      `${messages} matched SMS · ${journals} linked transaction${journals === 1 ? '' : 's'}`,
    linkedJournalsCount: (count: number) => `${count} linked transaction${count === 1 ? '' : 's'}`,
    regexCondition: 'Message must match a custom pattern',
    debitSms: 'Money out SMS',
    creditSms: 'Money in SMS',
    debit: 'Money out',
    credit: 'Money in',
    linkedJournal: 'Linked transaction',
    openLinkedJournal: 'Open linked transaction',
    linkedJournalUnavailable: 'Linked transaction is unavailable.',
    unlinkedMessage: 'No transaction linked',
    noMatchers: 'No message rules have been added.',
    proposalEvidence: (messages: number, journals: number) =>
      `${messages} linked message${messages === 1 ? '' : 's'} · ${journals} transaction${journals === 1 ? '' : 's'}`,
    editMatcher: 'Edit message rule',
    newMatcher: 'New message rule',
    useRegex: 'Advanced: use custom pattern',
    useFragments: 'Use readable key phrases',
    bodyRegex: 'Message custom pattern',
    indeterminateWarning:
      'This message rule has been holding messages for review. Fix or disable it.',
    invalidMatcherWarning: 'This message rule is invalid and will hold messages until it is fixed.',
    targetAccount: (name: string) =>
      name ? `Message rule for ${name}` : 'Message rule for this account',
    supportingExamples: 'Messages matching this message rule',
    autoPosted: 'Recorded automatically',
    linkedMisses: 'Linked messages this message rule misses',
    enabled: 'Message rule enabled',
    disabled: 'Message rule disabled',
    forget: 'Forget message rule',
    forgetTitle: 'Forget this message rule?',
    forgetMessage:
      'This removes the message rule and suppresses the same suggestion for this account.',
    save: 'Save message rule',
    duplicateMatcher:
      'Another message rule already has these conditions. Edit that message rule or use different conditions.',
    saveError: 'Could not save the message rule. Check the conditions and try again.',
    forgetError: 'Could not forget this message rule. Try again.',
    loadError: 'Could not load account message rule data.',
    overlapTitle: 'This message rule overlaps another account',
    overlapMessage:
      'Inspect the matching linked messages, then refine, move an existing message rule, or keep both.',
    moveMatcher: (accountName: string) => `Move message rule from ${accountName}`,
    coverage: (before: number, after: number) =>
      `Current message rule covers ${before} inspected messages; these changes cover ${after}.`,
  },
  gmailCapture: {
    automaticMessage:
      'For new matching bank emails, the app checks the sender’s signature and looks up its public key using Google Public DNS. The sender domain and key selector are sent to Google DNS; email content stays on this device. Supported verified emails can create transactions when automatic capture is enabled. Other emails need review.',
    connectMessage: [
      'Google’s gmail.readonly permission can read messages across your whole Gmail mailbox, not only transaction email. The app’s capture search checks only Inbox messages received after you connect it to a Space, including unrelated Inbox messages it may inspect on this device while matching.',
      'Each Space has its own Gmail cutoff and capture setting, but Google Sign-In uses one account across the app; use the same Google account for every connected Space. Email transactions need review unless you separately enable verified capture.',
      'For matched emails, the app saves the sender, subject, message IDs, and selected transaction details in its local inbox; it does not save full email bodies. Dismissing an inbox item or disconnecting Gmail does not erase its saved details. Use Factory Reset or clear app data to remove local copies.',
      'If Apple or Android device backup is enabled, it may keep a backup copy. Space backups may include saved transaction details but not full email bodies or Google access tokens. Google sign-in components handle access credentials; the app does not include them in your records or exported backups.',
      'Disconnect the Space to stop future Gmail checks. The app uses Gmail data only for this transaction capture and related record keeping, under Google’s API Services User Data Policy and its Limited Use requirements.',
    ].join('\n\n'),
    disconnectTitle: 'Stop Gmail for this space?',
    disconnectMessage:
      'This stops checking mail for this space. Your existing transactions remain. If this is the last connected Space, the app also asks Google to revoke access and sign out. You can manage Full Frills Balance access in your Google Account.',
    accountConflict:
      'Gmail uses one Google account across connected Spaces on this device. Reconnect with the same account. To switch accounts or restore a signed-out connection, disconnect Gmail from every connected Space first, then reconnect.',
  },
  privacyNotice: {
    ...privacySyncNotice('Space'),
    acknowledgementPromptDetails:
      'If you enable SMS import on Android, messages are checked on your device and original transaction texts remain there until you clear app data.\n\nYou can also connect Gmail.\n\nGoogle’s gmail.readonly permission can read messages across your whole mailbox, while the app checks only new Inbox messages received after connection, including unrelated Inbox messages it may inspect while matching.\n\nUnmatched messages and full email bodies are not retained.\n\nSelected details from matches stay locally without automatic expiry; dismissing an item or disconnecting Gmail does not delete them.\n\nUse Factory Reset, clear app data, or uninstall to remove local copies.\n\nGoogle Sign-In components manage access credentials; the app does not write tokens to records, logs, analytics, or exported backups.\n\nThe local database has no separate app-level encryption.\n\nOptional App Lock controls access to the app but does not encrypt stored files.\n\nUse a device screen lock and protect exported ZIP backups, which are not encrypted.\n\nEnabled Apple or Android device backups may retain copies.\n\nAutomatic capture and Android background checks are separate optional settings.\n\nVoice input is optional: on iOS, Apple Speech Recognition may send captured audio to Apple servers for processing; on Android, the selected speech service may process audio online.\n\nThe transcript is read on your device and, if you apply the draft, saved in its local transaction note.\n\nThe app does not store audio recordings, and analytics does not receive audio or transcript content.\n\nAnalytics does not receive email bodies, Gmail sender details, transaction amounts, merchants, balances, notes, or SMS text.\n\nPostHog receives the network IP address for analytics requests; the current project retains IP addresses and may infer approximate location such as country, region, and city.\n\nThe app uses information from Google APIs only for transaction capture and record keeping under Google’s API Services User Data Policy and its Limited Use requirements.',
    localBody:
      'Your accounts, transactions, transaction lines, categories, and balances are stored on this device.\n\nSMS transaction messages may also be retained locally with their sender.\n\nGmail is optional; if you connect it, selected details from matched Inbox messages are stored locally.\n\nSee the Gmail section below for what the app reads, how those details are protected, how long they remain, and how to remove them.\n\nOrdinary local use requires no app account. Signing in stores your email and display name with your cloud account, but does not upload financial records. If you turn on sync for a Space, its records are stored on our servers without end-to-end encryption.',
    onlineBody:
      'The app may request exchange rates and send limited analytics.\n\nAnalytics requests send your network IP address to PostHog; the current project retains IP addresses and may infer approximate location such as country, region, and city.\n\nVoice input is optional: on iOS, Apple Speech Recognition may send captured audio to Apple servers for processing; on Android, the selected system speech service may process it online.\n\nThe app reads the returned transcript on your device and, if you apply the draft, saves it in the local transaction note.\n\nThe app does not store audio recordings, and analytics does not receive audio or transcript content.\n\nIf you connect Gmail, Google processes sign-in and Gmail API requests directly from your device.\n\nIf you enable verified automatic capture, Google Public DNS receives the sender domain and DKIM key selector for signature lookup, without the email content.\n\nWe do not send Gmail content or parsed transaction details to our servers or analytics providers.\n\nAnalytics may send pseudonymous product and technical events, including Gmail sync status and capture counts, but not email bodies, sender details, transaction values, merchants, balances, notes, or SMS text.\n\nSession replay is disabled.\n\nThe app uses information from Google APIs only for the transaction capture and record keeping features described in its privacy policy, under Google’s API Services User Data Policy and its Limited Use requirements.',
    backupBody:
      'Exported backups are ZIP files saved or shared through your device and may include original SMS associated with exported space records and selected Gmail transaction details.\n\nThe app does not encrypt those files.\n\nIf Apple or Android device backup is enabled, it may also back up app data, including locally stored Gmail details.\n\nThese system backups are managed by your device and account settings; the app cannot access or remove their copies.',
    controlsBody:
      'Privacy Mode hides amounts in the app.\n\nApp Lock controls access to the app using your device biometrics or credentials, but does not encrypt stored files.\n\nTurn off automatic capture to stop automatic recording or disable background checks to stop background Gmail sync.\n\nDisconnect a Space to stop future Gmail checks and remove its local Gmail connection data.\n\nThis does not erase saved Gmail details.\n\nUse Factory Reset or clear app data to remove them; these actions also remove other local app data.\n\nExported backups and enabled device backups may retain separate copies.\n\nSigning out removes synced Spaces from this device but keeps local-only Spaces; cloud copies remain. Unsynced edits to removed Spaces can be lost. Data export, restore, and factory reset are available from Settings.',
    googleProtectionBody:
      'Google’s gmail.readonly permission can read across your mailbox; the app checks only new Inbox messages received after you connect a Space, directly from your device over HTTPS.\n\nMessage bodies are processed on your device and are not sent to Full Frills Balance servers, analytics, or crash reports.\n\nFor matched messages, the app stores the sender, subject, received time, message IDs, and selected transaction details in its app-private database.\n\nGoogle Sign-In manages access credentials; the app does not write tokens to records, logs, analytics, or exported backups.\n\nThe database has no separate app-level encryption.\n\nApp Lock controls access to the app but does not encrypt files.\n\nUse a device screen lock and protect exported ZIP backups, which are not encrypted.',
    googleRetentionBody:
      'Unmatched messages and full email bodies are not retained.\n\nMatched details remain on this device without automatic expiry, even if you dismiss an item or disconnect Gmail.\n\nThere is no delete control for one Gmail inbox item; use Factory Reset, clear app data, or uninstall to remove the app’s local records.\n\nDisconnecting stops future checks and asks Google to revoke access when no other Space uses the account, but it does not delete saved records or source messages.\n\nExported ZIPs and enabled device backups may keep separate copies that you manage yourself.',
    limitsBody:
      'Safe to Spend is an estimate based on the transactions you provide. Full Frills Balance is a record-keeping tool, not a bank, tax service, investment service, or financial adviser.',
  },
} satisfies Pick<
  CopyCatalogOverrides,
  'onboarding' | 'transactionCapture' | 'accountMatcher' | 'gmailCapture' | 'privacyNotice'
>;

export const PLAYFUL_CAPTURE_ONBOARDING = {
  onboarding: {
    moneyHint: 'Start with the account you reach for most.',
    reviewTitle: 'Your money at a glance',
    finishing: 'Getting your space ready…',
    welcome: { eyebrow: 'A little more clarity for your money' },
  },
  transactionCapture: {
    emptyReview: 'All caught up on categories.',
    suggestionsEmptyTitle: 'Nothing to review yet',
    savedSuggestionsEmptyTitle: 'No saved defaults yet',
  },
  accountMatcher: {
    noMatchers: 'No message rules yet.',
    noPendingProposals: 'No suggestions waiting.',
  },
} satisfies Pick<PlayfulCopyOverrides, 'onboarding' | 'transactionCapture' | 'accountMatcher'>;

export const MINIMAL_CAPTURE_ONBOARDING = {
  ...FRIENDLY_CAPTURE_ONBOARDING,
  onboarding: {
    ...FRIENDLY_CAPTURE_ONBOARDING.onboarding,
    progressIdentity: 'Space details',
    projectedRoom: 'Forecast end balance',
    reviewTitle: 'Your cash',
    finishing: 'Preparing space…',
    clarityDefinition:
      'Lower of cash today and the lowest projected cash balance, with a minimum of zero.',
    clarityFooter: 'Income counts on its expected date.',
  },
  transactionCapture: {
    ...FRIENDLY_CAPTURE_ONBOARDING.transactionCapture,
    title: 'Automatic capture',
    emptyReview: 'No categories to review.',
    inboxActionOpenJournal: 'Open transaction',
  },
  accountMatcher: {
    ...FRIENDLY_CAPTURE_ONBOARDING.accountMatcher,
    emptyHint: 'Add a message rule or choose a message.',
    noMatchers: 'No message rules yet.',
  },
} satisfies Pick<
  CopyCatalogOverrides,
  'onboarding' | 'transactionCapture' | 'accountMatcher' | 'gmailCapture' | 'privacyNotice'
>;
