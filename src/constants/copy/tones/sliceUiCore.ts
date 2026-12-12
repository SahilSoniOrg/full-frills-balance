import type { AppCopyCatalog } from '../classic/classicCatalog';
import type { CopyOverrides } from '../copyTypes';

type UiCore = Pick<
  AppCopyCatalog['ui'],
  | 'selection'
  | 'common'
  | 'update'
  | 'dashboard'
  | 'journal'
  | 'reports'
  | 'reportsV2'
  | 'alerts'
  | 'validation'
  | 'navigation'
  | 'formats'
>;
type PlayfulUiCore = CopyOverrides<
  Pick<AppCopyCatalog['ui'], 'selection' | 'dashboard' | 'journal' | 'reports' | 'navigation'>
> & { common?: CopyOverrides<Omit<AppCopyCatalog['ui']['common'], 'incompleteFx'>> };

export const FRIENDLY_UI_CORE = {
  selection: {
    signedTotal: 'Total with positive and negative amounts',
    directBalances: 'Direct balances',
    paymentAmounts: 'Selected amounts',
    partialAmount: (label: string) => `${label} (partial)`,
    totalUnavailable: 'Total unavailable',
    tapToSelect: 'Tap items to select',
    selectAllShort: 'All',
    clearShort: 'Clear',
    more: 'More',
    actionsSheetTitle: (count: number) => `Actions (${count} selected)`,
    exitSelection: 'Exit selection',
    toggleAll: 'Toggle all',
    moreActions: 'More bulk actions',
    countOfTotal: (selected: number, total: number) => `${selected} of ${total}`,
    selectedCount: (count: string | number, label: string) => `${count} ${label} selected`,
    average: (value: string) => `Avg ${value}`,
    remaining: (count: number) => `${count} left`,
    allSelected: 'All selected',
    itemTypes: {
      transaction: { singular: 'transaction', plural: 'transactions' },
      account: { singular: 'account', plural: 'accounts' },
      category: { singular: 'category', plural: 'categories' },
      payment: { singular: 'payment', plural: 'payments' },
    },
    hints: {
      mergeRequiresTwo: 'Select 2 or more',
      moveRequiresSameType: 'Select accounts of the same type',
    },
  },
  common: {
    personCount: (count: number) => (count === 1 ? '1 person' : `${count} people`),
    listLoadError: 'Could not load items',
    listLoadErrorSubtitle: 'Try again to reload this list.',
    retry: 'Retry',
    close: 'Close',
    back: 'Back',
    previousMonth: 'Previous month',
    nextMonth: 'Next month',
    clearFilters: 'Clear filters',
    clearSearch: 'Clear search',
    goBack: 'Go back',
    loading: 'Loading\u2026',
    loadingMore: 'Loading\u2026',
    iconPickerTitle: 'Select Icon',
    currencySearchPlaceholder: 'Search currencies\u2026',
    currencyEmptySearch: 'No currencies match that search.',
    closeCurrencyPicker: 'Close currency picker',
    save: 'Save',
    saveChanges: 'Save Changes',
    cancel: 'Cancel',
    delete: 'Delete',
    alert: 'Alert',
    confirm: 'Confirm',
    ok: 'OK',
    noTransactions: 'A fresh start. Add your first coffee, grocery run, or paycheck.',
    tryChangingFilters: 'No items match these filters',
    allTime: 'All Time',
    period: {
      daysLeft: (count: number) => `${count} ${count === 1 ? 'day' : 'days'} left`,
      previousButton: 'Previous period',
      nextButton: 'Next period',
      backToToday: 'Back to today',
      sameDay: (date: string) => `vs ${date}`,
      total: (period: string) => `${period} total`,
      lastPeriod: 'Last period',
      lastPeriodSamePoint: 'Last period, same point',
    },
    searchPlaceholder: 'Search\u2026',
    none: 'None',
    actions: 'Actions',
    moreActions: 'More actions',
    closeActions: 'Close actions',
    incompleteFx: {
      reviewDetails: 'Review details',
      detailsTitle: 'Why these figures are incomplete',
      safeToSpendDetailsTitle: 'Why this estimate is incomplete',
      budgetDetailsTitle: 'Why this budget is incomplete',
      reportsDetailsTitle: 'Why these report figures are incomplete',
      cashFlowDetailsTitle: 'Why this cash flow is incomplete',
      detailsIntro: (currency: string) =>
        `Some amounts were left out because they could not be converted to ${currency}.`,
      budgetDetailsIntro:
        'Some transaction lines could not be valued because transaction details or a historical exchange rate was unavailable. Budget figures may be incomplete.',
      reportsDetailsIntro:
        'Some figures may be incomplete because transaction details or a historical exchange rate is unavailable.',
      excludedStartingBalancesTitle: 'Left out',
      excludedStartingBalance: (accountName: string, amount: string) =>
        `${accountName}: ${amount} was not included.`,
      missingCurrentExchangeRate: (from: string, to: string) =>
        `No current ${from} → ${to} exchange rate is available.`,
      missingHistoricalRatesTitle: 'Missing historical rates',
      missingHistoricalExchangeRate: (from: string, to: string, date: string) =>
        `No historical ${from} → ${to} exchange rate was available for ${date}.`,
      groupedRatesNote:
        'Rates are grouped by currency pair and date. Each missing rate can affect multiple transactions.',
      additionalRatesNotListed: (count: number) =>
        `${count} additional missing rate${count === 1 ? '' : 's'} not listed.`,
      unidentifiedItems:
        'The affected transaction lines are not available to list here. Their amounts are left out of this total.',
      safeToSpendUnidentifiedItems:
        'Other affected transaction, budget, or projected amounts are not available to list here.',
      refreshCurrentRates: 'Refresh rates',
      refreshingCurrentRates: 'Refreshing rates\u2026',
      currentRatesRefreshResult: (updated: number, missing: number) =>
        updated > 0
          ? `Updated ${updated} rate${updated === 1 ? '' : 's'}; ${missing} still unavailable.`
          : 'The latest rates are still unavailable. You can enter them manually.',
      manualRatesTitle: 'Enter the current rate manually',
      manualRatesDescription:
        'Enter how much of the second currency equals 1 unit of the first. This becomes the current spot rate across the app; historical report dates keep their own rates.',
      manualRateInputLabel: (from: string, to: string) => `1 ${from} in ${to}`,
      saveManualRates: 'Use manual rate',
      savingManualRates: 'Saving rate\u2026',
      manualRateSaveFailed: 'Could not save the manual rate. Try again.',
    },
  },
  update: {
    checking: 'Checking for updates\u2026',
    requiredTitle: 'Update required',
    requiredSubtitle:
      'This version of Full Frills is no longer supported. Update the app to keep using your records.',
    availableMessage: 'A newer version of Full Frills Balance is available.',
    updateNow: 'Update now',
    ready: 'Update downloaded. Restart when you\u2019re ready.',
    restart: 'Restart to update',
    later: 'Later',
    downloading: (progress?: number) =>
      progress === undefined
        ? 'Downloading update\u2026'
        : `Downloading update… ${Math.round(progress * 100)}%`,
    installing: 'Installing update\u2026',
    installFailed: 'The update could not be installed. Try again.',
    finishEditing: 'Save or discard your changes before restarting to update.',
    retry: 'Check again',
    unavailable: 'We could not open the app store. Check your connection and try again.',
    exportBackup: 'Export a backup first',
    exportingBackup: 'Preparing backup\u2026',
    exportHint: 'Want to leave instead? Save a backup of all your spaces before updating.',
    exportFailed: 'Could not create the backup. Try again.',
    viewChangelog: "See what's new",
    changelogTitle: "What's new",
    exportScopeTitle: 'Backup scope',
    exportScopeActive: 'This space',
    exportScopeAll: 'All spaces',
    exportScopeSelected: 'Choose spaces',
    exportScopeSelectedCount: (count: number) => `${count} space${count === 1 ? '' : 's'} selected`,
    exportScopeAllCount: (count: number) => `${count} space${count === 1 ? '' : 's'}`,
  },
  dashboard: {
    emptyTitle: 'A fresh start',
    emptySubtitle: 'Record a coffee, bill, or paycheck to see your balance come alive.',
    recentJournalEntries: 'Recent transactions',
    searchResults: 'Results',
    greeting: (name: string) => (name ? `Hi, ${name}` : 'Welcome back'),
    insightsTitle: 'Insights',
    safeToSpendTitle: 'Safe to Spend',
    triggeringTransactionsTitle: 'Source Activity',
    dismissedNotificationsTitle: 'Dismissed',
    noDismissedNotifications: 'No dismissed notifications.',
    restore: 'Restore',
    manageDismissed: 'Manage',
    assets: 'Cash accounts',
    debts: 'Upcoming Bills & Cards',
    budgets: 'Money Set Aside',
    bills: 'Bills',
    shortfall: 'Below zero',
    shortfallUnit: 'short',
    shortfallSubtitle: 'The forecast reaches a negative balance.',
    neededForObligations: 'Set aside',
    afterObligations: 'Available to spend',
    afterCommitmentsForDays: (days: number) => `After commitments over ${days} days`,
    insightDetails: {
      title: 'Behind This Number',
      emptyTitle: 'No activity found',
      emptySubtitle: 'The transactions behind this note are no longer in your records.',
      impact: 'Effect on Safe to Spend',
      whyThisAppeared: 'Why: ',
      recommendedAction: 'What to do next',
      basisText: (days: number) => `Based on your last ${days} days`,
      severityLabel: {
        high: 'Big impact',
        medium: 'Moderate impact',
        low: 'Small impact',
      },
    },
    noDataForBreakdown:
      'The forecast falls below zero, so no amount is available. Tap info to see what is included.',
    safeToSpendExplanation: {
      title: 'How Safe to Spend Works',
      intro:
        'Safe to Spend is the lower of your cash today and the lowest projected balance over the forecast. It is zero if the forecast falls below zero. Income counts from its expected date.',
      unlocks:
        'Money needed for upcoming bills is accounted for in the estimate, even if your bank balance looks high.',
      formulaTitle: 'Forecast inputs',
      formulaItems: [
        'Cash accounts: balances in cash, wallet, checking, savings, money market, and emergency-fund accounts.',
        (days: number) =>
          `Money coming in: expected paychecks and deposits in the next ${days} days.`,
        (days: number) =>
          `Money set aside: bills, rent, subscriptions, and budgets over the next ${days} days.`,
        'Card balances: money owed soon that is already included in money set aside.',
        'Safe to Spend: the lower of cash today and the lowest projected balance, with a floor of zero.',
      ],
      bucketTitle: 'Forecast inputs (dated, not a simple sum)',
      exampleTitle: 'Current Picture',
      benefitsTitle: 'Why it keeps you safe',
      benefits: [
        'You see what is truly free to spend after commitments are handled.',
        'Upcoming bills are included before they leave your bank.',
        'Tap any category to see every single transaction behind it.',
      ],
      footer: 'Calculated from your accounts, planned payments, and category budgets.',
      closeCta: 'Got it',
      logicNote:
        'Income counts on its expected date. A later paycheck does not cover an earlier bill at the earlier point in the forecast.',
    },
    legendDetails: {
      safeTitle: 'Safe to Spend',
      safeDesc: (days: number) =>
        `The lower of cash today and the lowest projected balance over ${days} days, with a floor of zero.`,
      committedTitle: 'Money Set Aside',
      committedDesc: (days: number) =>
        `Money counted for bills, upcoming payments, and category budgets in the next ${days} days.`,
      debtsTitle: 'Bills & Card Balances',
      debtsDesc: (days: number) =>
        `Balances you owe soon. The amount due in the next ${days} days is already included in money set aside.`,
      inflowTitle: 'Money Coming In',
      inflowDesc: (days: number) => `Expected paychecks and deposits within ${days} days.`,
    },
    safeToSpendUi: {
      forecastUnavailable: 'Forecast unavailable. Your spending amount could not be calculated.',
      cashBalanceChart: (days: number) => `Cash balance (${days}-day forecast)`,
      chartTimeline: 'History \u00B7 Today \u00B7 Forecast',
      chartHistory: 'History',
      chartForecast: 'Forecast',
      forecastStale: 'Showing the last available forecast. The latest refresh failed.',
      safePrefix: 'Safe to Spend:',
      committedPrefix: 'Reserved:',
      debtsPrefix: 'Upcoming:',
      inflowPrefix: 'Incoming:',
      financiallySecure: 'Available',
      assetsBucket: 'Cash accounts',
      debtsBucket: 'Upcoming Bills & Cards',
      debtsHint: 'Balances you still owe and have not matched to a repayment plan.',
      debtsCallout: 'The amount due is already included in money set aside.',
      budgetsBucket: 'Budget Reserves',
      categoriesUsed: 'Categories used',
      accountsUsed: 'Accounts used',
      noneDetectedYet: 'None found',
      safeToSpendLine: 'Safe to Spend:',
      plannedPayments: 'Upcoming bills',
      plannedJournals: 'Planned transfers',
      activeBudgets: (days: number) => `Budget reserves (${days} days)`,
      breakdownByAccount: 'By account',
      totalCommitted: 'Total set aside',
      creditCardStatements: 'Card statements',
      otherLiquidLiabilities: 'Other upcoming payments',
      totalBalanceInfo: 'Total balance',
      upcomingIncome: 'Money coming in',
      emptyAccounts: 'No accounts in this group',
      noFutureIncome: 'No upcoming money scheduled',
      remainingCashBuffer: 'Lowest projected balance',
      unplannedBalance: 'Free to spend',
      scheduledCommitment: 'Scheduled amount',
      waitingForIncome: 'Waiting on payday',
      calculationLedger: 'Calculation details',
      projectedLabel: 'Projected',
      incompleteEstimateWarning:
        'Some amounts could not be included. This estimate may be incomplete.',
    },
    lowConfidenceWarning: (days: number) =>
      `Last transaction ${days} ${days === 1 ? 'day' : 'days'} ago, so this number may be missing recent activity.`,
    safeToSpendProvenance: {
      basedOn: (date: string, days: number, updatedAt?: string) =>
        `Based on ${date} · ${days}-day forecast${updatedAt ? ` · updated ${updatedAt}` : ''}`,
      savedLessThanMinuteAgo: 'Saved less than a minute ago',
      savedAgo: (hours: number, minutes: number) => `Saved ${hours}h ${minutes}m ago`,
    },
    safeToSpendConstraint: {
      title: 'What limits this amount',
      basedOn: (date: string) => `Based on ${date}.`,
      horizon: (days: number) => `Lowest dated balance over ${days} days.`,
      staleNote: 'This is a saved estimate and may be out of date.',
      forecastDay: (day: number) => `day ${day}`,
      cashAvailableNow: 'Cash available now',
      cashCeilingBinds: 'Limit: cash available now',
      lowestProjectedBalance: (date: string) => `Lowest projected balance · ${date}`,
      laterIncomeNote: 'Money arriving later does not cover bills due before it arrives.',
      heldThroughLowPoint: 'Held through the low point',
      projectedShortfall: 'Forecast shortfall',
      includedOutflow: 'Included money out',
      expectedInflow: (date: string) => `Expected money in · first on ${date}`,
    },
    hub: {
      title: 'Review',
      activeTab: 'Active',
      dismissedTab: 'Dismissed',
      unreadSmsTitle: (count: number) =>
        `${count} receipt${count === 1 ? ' needs' : 's need'} review`,
      unreadSmsSubtitle: 'Review and add them to your balance.',
      emptyState: 'All caught up. Everything is in order.',
      noDismissed: 'No dismissed items.',
      restore: 'Restore',
      dismiss: 'Dismiss',
      reviewEntries: 'Review transactions',
      emergencyFund: {
        title: 'No Rainy-Day Cushion Set Up',
        description: 'You don\u2019t have an account marked as an Emergency Fund.',
        highlight: 'A rainy-day cushion protects your daily spending from unexpected surprises.',
        fixTitle: 'How to set one up',
        step1: 'Add a savings account.',
        step2: 'Choose the Emergency Fund subtype.',
        step3: 'Money in that account stays separate from your everyday spending.',
        actionClose: 'Close',
        actionCreate: 'Add account',
        insight: {
          message: 'No Rainy-Day Cushion Set Up',
          description: 'You don\u2019t have an account marked as an Emergency Fund.',
          suggestion:
            'A separate emergency pot keeps unexpected costs from derailing your daily spending.',
        },
      },
      subscriptionAmnesia: {
        message: 'Review this subscription',
        description: (desc: string, acc: string) =>
          `"${desc}" in "${acc}" keeps charging you regularly.`,
        suggestion: 'Still using this, or time to cancel and save?',
      },
      spendingSpike: {
        message: 'Spending higher than usual',
        description: (subtype: string, percent: number) =>
          `"${subtype}" is running ${percent}% higher than your usual pace.`,
        suggestion: 'Based on your recent spending pace.',
      },
    },
    notifications: {
      impact: 'Effect',
      whyThisAppeared: 'Reason: ',
      basedOnLastDays: (days: number) => `Based on the last ${days} days`,
      triggersCount: (count: number) => (count === 1 ? '1 trigger' : `${count} triggers`),
      nextStep: 'Next: ',
      planEmergencyFund: 'Emergency Fund account not found',
    },
  },
  journal: {
    csvExport: {
      label: 'Export CSV',
      hint: 'Export all transactions matching the current period and filters, including unloaded pages.',
      preparing: 'Preparing CSV\u2026',
      empty: 'No transactions match these filters.',
      error: 'Could not export transactions. Try again.',
      unavailable: 'File sharing is unavailable on this device. Try exporting on another device.',
    },
    emptyTitle: 'Clean slate',
    emptySubtitle: 'No transactions match the current search or date range.',
    emptyInPeriod: (period: string) => `No transactions in ${period}`,
    search: {
      placeholder: 'Search description or notes...',
      emptyTitle: 'No transactions found',
      emptySubtitle: 'Try adjusting your filters or search terms',
      clearReportScope: 'Clear scope',
      clearReportScopeA11y: 'Clear report drill-down scope',
      reportScopeLabel: (scope: string) => `Report drill-down · ${scope}`,
      allAccounts: 'All Accounts',
      accountsCount: (count: number) => `${count} Accounts`,
      filterByAccounts: 'Filter by Accounts',
      minAmount: 'Min Amount',
      maxAmount: 'Max Amount',
      amountRangeTo: 'to',
    },
    bulk: {
      mergeAnalyzing: 'Analyzing merge preview\u2026',
      changeAccountChecking: 'Checking transaction structure\u2026',
    },
    transactions: 'Transactions',
    plannedPayments: 'Planned payments',
    upcoming: 'Scheduled',
    searchResults: 'Results',
    more: (count: number) => `+${count} more`,
    from: 'From: ',
    to: 'To: ',
    transaction: 'Transaction',
    transfer: 'Transfer',
    expense: 'Expense',
    income: 'Income',
    newEntryFab: {
      label: 'New transaction',
      openOptions: 'Open new transaction options',
      closeOptions: 'Close new transaction options',
    },
    transactionCount: (count: number) => (count === 1 ? '1 transaction' : `${count} transactions`),
    reconciledUntilHere: (dateText: string) => `Checked through ${dateText}`,
    errors: {
      missingExchangeRate: (from: string, to: string) =>
        `No exchange rate from ${from} to ${to} was available, so this transaction was left out of the daily net amount.`,
    },
    entryModes: {
      basic: {
        label: 'Simple',
        subtitle: 'One transaction with one account on each side',
        bestFor: 'Best for most expenses, income, and transfers',
      },
      allocation: {
        label: 'Split',
        subtitle: 'One transaction divided between several categories',
        bestFor: 'Best for a receipt or deposit that covers several things',
      },
      expert: {
        label: 'Advanced',
        subtitle: 'One custom transaction with multiple From and To lines',
        bestFor: 'Best for fees, payroll, adjustments, or split funding',
      },
      batch: {
        label: 'Batch',
        subtitle: 'Several separate transactions entered together',
        bestFor: 'Best for catching up from a statement or a list of receipts',
      },
    },
  },
  reports: {
    title: 'Reports',
    loadError: "We couldn't build this report. Pull to refresh or try again.",
    tabs: {
      overview: 'Overview',
      spending: 'Spending',
      wealth: 'Wealth',
    },
    netWorthChange: 'Net Worth Change',
    netWorthHistory: 'Net Worth History',
    summaryTitle: 'Period Summary',
    comparedWithPrevious: 'Compared with previous period',
    noPreviousPeriod: 'No previous period to compare',
    summaryHighlights: 'Highlights',
    largestSpendingCategory: 'Largest spending category',
    highestSpendingDay: 'Highest-spend day',
    netFlow: 'Net flow',
    netFlowChange: 'Net flow change',
    viewTransactions: 'View transactions',
    totalIncome: 'Income',
    totalExpense: 'Expense',
    incomeBreakdown: 'Income Breakdown',
    spendingBreakdown: 'Spending Breakdown',
    spendingByAccount: 'Spending by Account',
    spendingByCategory: 'Spending by Category',
    incomeByCategory: 'Income by Category',
    spendingHeatmap: 'Spending Heatmap',
    activityCalendar: 'Activity Calendar',
    dailyMomentum: 'Daily Momentum',
    heatmapSubtitle: 'When you tend to spend throughout the week.',
    noData: 'No activity in this period.',
    showLess: 'Less',
    showAll: (count: number) => `All (${count})`,
    assets: 'Money you have',
    liabilities: 'Money you owe',
    liabilitiesShort: 'Owe',
    incomeShort: 'Inc',
    expenseShort: 'Exp',
    maxLabel: 'Max',
    categoryOther: 'Other',
    chartNoData: 'No activity to show yet',
    moneyFlowTitle: 'Where Your Money Goes',
    filtersTitle: 'Report filters',
    filtersSubtitle: 'Choose the date range and accounts for this report.',
    applyFilters: 'Apply Filters',
    dateFilter: 'Date',
    filterByAccounts: 'Filter by Accounts',
    allAccounts: 'All Accounts',
    accountCount: (count: number) => (count === 1 ? '1 Account' : `${count} Accounts`),
    viewDetails: 'View Details',
    today: 'Today',
    sankeyTotalIncome: 'Total Income',
    sankeySurplus: 'Saved / Left Over',
    sankeyDrawdown: 'Drawn from Savings',
    sankeyIncomeColumn: 'Income',
    sankeySpendingColumn: 'Spending',
    sankeyIncomeLabel: (name: string) => `Income · ${name}`,
    sankeyExpenseLabel: (name: string) => `Spent · ${name}`,
    incompleteFxWarning:
      'Some figures may be incomplete because transaction details or a historical exchange rate is unavailable.',
    heatmap: {
      spendingMeaning:
        'Each cell totals money out from selected income and expense accounts for one weekday and local hour. Weekdays run Monday to Sunday.',
      spendingInterpretation:
        'A darker cell means a larger total than lighter cells, scaled against the busiest cell. Color intensity is not linear and does not represent a transaction count.',
      calendarMeaning:
        "Each cell shows a report history bucket's net expense after refunds. Short ranges use daily buckets; longer ranges use monthly totals plotted at the bucket start date.",
      calendarInterpretation:
        'Columns run Sunday to Saturday and rows mark calendar weeks. Darker cells mean higher net expense relative to the busiest cell; shading uses a square-root scale.',
    },
  },
  reportsV2: {
    title: 'Money overview',
    previousFilterResults:
      'Showing results from the previous filters while this report updates. Drilldowns and data actions are paused until matching results arrive.',
    incompleteFxWarning:
      'Some cross-currency activity was omitted because no historical exchange rate was available.',
    fetchMissingRates: 'Fetch missing rates',
    fetchMissingRatesTitle: 'Look up historical rates?',
    fetchMissingRatesMessage:
      'We will look up historical rates for the omitted transactions, then refresh this report. Recorded amounts stay as they are.',
    fetchMissingRatesConfirm: 'Fetch rates',
    fetchMissingRatesNone: 'Nothing needed a rate lookup.',
    fetchMissingRatesUnavailable: 'No historical rates were available for these transactions.',
    fetchMissingRatesPartial: (fetched: number, failed: number) =>
      `Found ${fetched} rate${fetched === 1 ? '' : 's'}. ${failed} still unavailable.`,
    fetchMissingRatesSuccess: (fetched: number) =>
      `Found rates for ${fetched} currency date${fetched === 1 ? '' : 's'}. Refreshing the report.`,
    fetchMissingRatesFailed: 'Could not fetch historical rates. Try again when you are online.',
  },
  alerts: {
    success: 'Success',
    error: 'Error',
    warning: 'Warning',
    info: 'Info',
    validationError: 'Check your details',
    databaseError: 'Storage error',
    connectionError: 'Connection error',
    genericError: 'Something didn\u2019t go as planned. Your balance remains completely unchanged.',
    databaseErrorMessage: 'Could not save this change to your phone\u2019s storage.',
    networkErrorMessage: 'Could not reach the network.',
  },
  validation: {
    accountNameRequired: 'Enter an account name',
    accountNameTooShort: (min: number) => `Use at least ${min} characters`,
    accountNameTooLong: (max: number) => `Use ${max} characters or fewer`,
    invalidCharacters: 'This name contains characters the app cannot save',
    simpleModeTooManyLines: 'Simple mode supports max 2 lines.',
  },
  navigation: {
    workplaceSection: 'Space',
    exploreSection: 'Explore',
    transactionsSection: 'Transactions',
    personalSection: 'Personal',
    deviceSection: 'This device',
    tabAccessibilityLabel: (tabLabel: string) => `Open ${tabLabel}`,
    tabDescriptions: {
      dashboard: 'Dashboard: your balance overview and recent activity.',
      accounts: 'Accounts: manage your accounts and categories.',
      commitments: 'Plans: manage budgets and scheduled payments.',
      activity: 'Transactions: browse and search your transactions.',
    },
    privacyDescription: (hidden: boolean, overridden: boolean) =>
      `Balances are ${hidden ? 'hidden' : 'visible'} on this page. ${
        overridden
          ? 'This page differs from your privacy preference.'
          : 'Using your privacy preference.'
      } Tap to change visibility on this page only.`,
    allSettings: 'All settings',
    drawerTitle: 'Navigation drawer',
    choosePage: 'Choose page',
    closeDrawer: 'Close navigation drawer',
    workplacesGroup: 'Spaces',
    activeWorkplace: (name: string) => `Active space: ${name}`,
    chooseWorkplaceHint: 'Choose which space to open',
    workplaceNowActive: (name: string) => `${name} is now active.`,
    currentWorkplaceHint: 'Current space',
    switchToWorkplaceHint: (name: string) => `Switch to ${name}`,
    addTransactionHeading: 'Add a transaction',
    addToTab: (tabLabel: string) => `Add to ${tabLabel}`,
    inWorkplace: (name: string) => `In ${name}`,
    category: 'Category',
    workplaceBound: {
      title: 'Wrong space',
      message: 'This draft belongs to a different space. Close it and start again.',
      closeDraft: 'Close draft',
    },
  },
  formats: {
    date: 'YYYY-MM-DD',
  },
} satisfies UiCore;

export const PLAYFUL_UI_CORE: PlayfulUiCore = {
  common: { noTransactions: 'Your story starts here. Add your first transaction.' },
  dashboard: {
    emptyTitle: 'A fresh page',
    emptySubtitle: 'Add a transaction to bring your balance into view.',
    greeting: (name: string) => (name ? `Hello, ${name}` : 'Welcome back'),
    hub: {
      emptyState: 'All caught up.',
      subscriptionAmnesia: {
        message: 'Time for a subscription check-in?',
        suggestion: 'See if this subscription still works for you.',
      },
    },
  },
  journal: {
    emptyTitle: 'Nothing here yet',
    emptySubtitle: 'Try a different search or date range.',
    search: { emptyTitle: 'No matches yet' },
  },
  reports: {
    noData: 'Nothing to show for this period yet.',
    chartNoData: 'Your chart is waiting for activity',
  },
};

export const MINIMAL_UI_CORE: CopyOverrides<UiCore> = {
  ...FRIENDLY_UI_CORE,
  common: {
    ...FRIENDLY_UI_CORE.common,
    noTransactions: 'Add your first transaction.',
    listLoadErrorSubtitle: 'Try again.',
    tryChangingFilters: 'No matching items',
    loadingMore: 'Loading…',
    iconPickerTitle: 'Choose icon',
  },
  update: {
    ...FRIENDLY_UI_CORE.update,
    requiredSubtitle:
      'This version is no longer supported. Update Full Frills to keep using your records.',
    ready: 'Update downloaded. Restart to install.',
    exportHint: 'Save a backup of all spaces before updating.',
  },
  dashboard: {
    ...FRIENDLY_UI_CORE.dashboard,
    emptyTitle: 'No transactions yet',
    emptySubtitle: 'Add a transaction to see your balance.',
    triggeringTransactionsTitle: 'Source activity',
    noDismissedNotifications: 'No dismissed notifications.',
    shortfall: 'Below zero',
    shortfallSubtitle: 'The forecast reaches a negative balance.',
    noDataForBreakdown:
      'The forecast falls below zero, so no amount is available. Tap info for details.',
    safeToSpendExplanation: {
      ...FRIENDLY_UI_CORE.dashboard.safeToSpendExplanation,
      intro:
        'Safe to Spend is the lower of cash today and the lowest projected balance over the forecast. It is zero if the forecast falls below zero. Income counts from its expected date.',
      formulaItems: [
        'Cash: cash, wallet, checking, savings, money market, and emergency-fund accounts.',
        ...FRIENDLY_UI_CORE.dashboard.safeToSpendExplanation.formulaItems.slice(1, 4),
        'Safe to Spend: the lower of cash today and the lowest projected balance, with a floor of zero.',
      ],
    },
    legendDetails: {
      ...FRIENDLY_UI_CORE.dashboard.legendDetails,
      safeDesc: (days: number) =>
        `Lower of cash today and the lowest projected balance over ${days} days; zero if negative.`,
    },
    safeToSpendUi: {
      ...FRIENDLY_UI_CORE.dashboard.safeToSpendUi,
      assetsBucket: 'Cash',
    },
    insightDetails: { ...FRIENDLY_UI_CORE.dashboard.insightDetails, title: 'Details' },
  },
  journal: {
    ...FRIENDLY_UI_CORE.journal,
    emptyTitle: 'No transactions',
    emptySubtitle: 'Try another search or date range.',
    search: {
      ...FRIENDLY_UI_CORE.journal.search,
      emptyTitle: 'No matches',
      emptySubtitle: 'Change your search or filters',
    },
  },
  reports: {
    ...FRIENDLY_UI_CORE.reports,
    noData: 'No activity this period.',
    chartNoData: 'No activity yet',
    filtersSubtitle: 'Choose dates and accounts.',
  },
  reportsV2: { ...FRIENDLY_UI_CORE.reportsV2 },
  alerts: { ...FRIENDLY_UI_CORE.alerts },
  validation: { ...FRIENDLY_UI_CORE.validation },
  navigation: { ...FRIENDLY_UI_CORE.navigation },
  formats: { ...FRIENDLY_UI_CORE.formats },
  selection: { ...FRIENDLY_UI_CORE.selection, tapToSelect: 'Select items' },
};

export const FRIENDLY_NOT_FOUND: CopyOverrides<AppCopyCatalog['notFound']> = {
  headerTitle: 'Not found',
  title: 'Page not found',
  subtitle: 'This link may be broken or the page may have moved. Return to your dashboard.',
  action: 'Back to dashboard',
};

export const PLAYFUL_NOT_FOUND: CopyOverrides<AppCopyCatalog['notFound']> = {};

export const MINIMAL_NOT_FOUND: CopyOverrides<AppCopyCatalog['notFound']> = {
  headerTitle: 'Not found',
  title: 'Page not found',
  subtitle: 'The link may be broken or the page may have moved.',
  action: 'Back to dashboard',
};
