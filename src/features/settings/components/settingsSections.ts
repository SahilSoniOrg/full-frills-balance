import { getCopyCatalog, type CopyToneId } from '@/src/constants';
import { Icon, type IconName } from '@/src/components/core';
import { Platform } from 'react-native';
import { accountSpacesCopy } from '@/src/constants/copy/domains/accountSpacesCopy';

/** Every navigation target the settings hub and search can open. */
export type SettingsActions = {
  onProfile: (target?: string) => void;
  onAppearance: (target?: string) => void;
  onCaptureWorkspace: (target?: string) => void;
  onSpendingReminders: (target?: string) => void;
  onSmsSettings: (target?: string) => void;
  onSmsInbox: () => void;
  onPrivacy: (target?: string) => void;
  onPrivacyNotice: () => void;
  onCurrentWorkplace: (target?: string) => void;
  onManageSpaces: (target?: string) => void;
  onDataManagement: (target?: string) => void;
  onMaintenance: (target?: string) => void;
  onAbout: (target?: string) => void;
  onDeviceSettings: (target?: string) => void;
  onCloudAccount: (target?: string) => void;
  onSyncConflicts: (target?: string) => void;
};

/**
 * One settings destination. The same entry feeds settings search and, when it has a `hub`
 * block, a row on the main settings screen (under the entry's `section`).
 */
type SettingsEntry = {
  /** Search id; also the rendered focus target unless `focusId` is set. */
  id: string;
  focusId?: string;
  icon: IconName;
  title: string;
  description: string;
  /** Search breadcrumb, and the main-screen section for hub rows. */
  section: string;
  keywords: string[];
  action: keyof SettingsActions;
  /** Limit to one OS, or every native mobile OS (excludes web). */
  platform?: 'android' | 'native';
  /** Runtime gate; omitted entries are always eligible once the platform matches. */
  gate?: Exclude<keyof SettingsSearchCapabilities, 'workplaceSync'>;
  /** Hub-only rows are not indexed by search. */
  searchable?: false;
  /** Row on the main settings screen; icon/title/description default to the search copy. */
  hub?: { testID: string; icon?: IconName; title?: string; description?: string };
};

/** Runtime availability for gated search rows (feature flags, connection state, etc.). */
export type SettingsSearchCapabilities = {
  smsReviewAlerts: boolean;
  shortcutSmsControl: boolean;
  /** Matches Capture & review: feature flag on, or Gmail already connected. */
  gmailCapture: boolean;
  /** Nested Gmail toggles that require an active connection. */
  gmailCaptureConnected: boolean;
  /** Account recognition help: flag on and Gmail connected. */
  gmailCaptureAccountHelp: boolean;
  /** Cloud account search rows when this build has Supabase configured. */
  cloudSync: boolean;
  workplaceSync?: 'local' | 'synced' | 'unknown';
};

const DEFAULT_SETTINGS_SEARCH_CAPABILITIES: SettingsSearchCapabilities = {
  smsReviewAlerts: Platform.OS === 'android',
  shortcutSmsControl: false,
  gmailCapture: false,
  gmailCaptureConnected: false,
  gmailCaptureAccountHelp: false,
  cloudSync: false,
};

export type SettingsSearchItem = Omit<SettingsEntry, 'focusId' | 'action' | 'hub' | 'gate'> & {
  focusId: string;
  navigate: (target: string) => void;
  searchableText: string;
};

type EntryExtras = Partial<Omit<SettingsEntry, 'id' | 'icon' | 'title' | 'description'>>;
type Row = Omit<SettingsEntry, 'section' | 'action'> & EntryExtras;

const row = (
  id: string,
  icon: IconName,
  title: string,
  description: string,
  keywords: string[],
  extras: EntryExtras = {},
): Row => ({ id, icon, title, description, keywords, ...extras });

/** Rows that live on one settings screen (`action`) under one search `section`. */
const screen = (
  section: string,
  action: keyof SettingsActions,
  rows: Row[],
  extras: EntryExtras = {},
): SettingsEntry[] => rows.map(r => ({ section, action, ...extras, ...r }));

const ANDROID = { platform: 'android' } as const;
const NATIVE = { platform: 'native' } as const;

function getSettingsEntries(
  copyTone?: CopyToneId,
  sync: SettingsSearchCapabilities['workplaceSync'] = 'unknown',
): SettingsEntry[] {
  const catalog = getCopyCatalog(copyTone);
  const s = catalog.ui.settings;
  const captureCopy = catalog.transactionCapture;
  const gmailCopy = catalog.gmailCapture;
  const privacyCopy = catalog.privacyNotice;
  const cloudCopy = catalog.cloudAccount;
  const spacesCopy = accountSpacesCopy(copyTone ?? 'classic');
  const conflictCopy = catalog.syncConflicts;
  const {
    sections: sec,
    hub,
    personalization: me,
    appearance: look,
    privacy,
    data,
    hubSections,
  } = s;
  const DISPLAY = hubSections.displayOptions;
  const CAPTURE = captureCopy.title;
  // prettier-ignore
  return [
    ...screen(hubSections.yourAccount, 'onProfile', [
      row('profile', Icon.User, spacesCopy.account, hub.profileDescription, ['profile', 'account', 'sign in', 'sign-in'], { hub: { testID: 'settings-profile' } }),
      row('profile-name', Icon.User, me.yourName, me.yourNameDesc, ['account', 'name', 'profile', 'user']),
      row('devices', Icon.Settings, sec.devicesAndSessions, hub.devicesDescription, ['device', 'registered', 'android'], { action: 'onDeviceSettings', hub: { testID: 'settings-devices' } }),
      row('cloud-account', Icon.Refresh, cloudCopy.title, cloudCopy.searchDescription, ['cloud', 'account', 'sync', 'sign in', 'publish', 'download'], {
        action: 'onCloudAccount',
        gate: 'cloudSync',
      }),
    ]),
    ...screen(hubSections.workplaces, 'onManageSpaces', [
      row('manage-spaces', Icon.Briefcase, spacesCopy.manageSpaces, spacesCopy.spacesDescription, ['spaces', 'workplaces', 'cloud', 'restore', 'create', 'switch', 'add'], { hub: { testID: 'settings-manage-spaces' } }),
    ]),
    ...screen(hubSections.workplaces, 'onCurrentWorkplace', [
      row('workplace', Icon.Briefcase, hubSections.currentWorkplaceTitle, hubSections.currentWorkplaceDesc, ['workplace', 'space', 'books', 'records', 'rename', 'icon', ...(sync === 'unknown' ? ['delete', 'remove', 'danger'] : [])], {
        focusId: 'active-workplace',
        hub: { testID: 'settings-current-workplace', title: sec.workplace, description: hub.currentWorkplaceDescription },
      }),
      row('auto-settle-people', Icon.Handshake, 'Auto-settle People balances', 'Automatically record non-cash transactions to offset amounts owed for a person in the same currency', ['people', 'auto-settle', 'settle', 'balances']),
      row('currency', Icon.Bank, s.currency.title, s.currency.description, ['workplace', 'space', 'money', 'currency code', 'default currency']),
      row('safe-to-spend-forecast', Icon.Safe, me.forecastTitle, me.forecastDesc, ['workplace', 'space', 'money', 'safe to spend', 'forecast', 'horizon', '30 days', '60 days', '90 days']),
      ...(sync === 'local' ? [
        row('delete-workplace', Icon.Delete, hubSections.deleteWorkplaceTitle, hubSections.deleteWorkplaceDesc, ['workplace', 'space', 'delete', 'remove', 'danger']),
      ] : []),
      ...(sync === 'synced' ? [
        row('remove-workplace-from-device', Icon.Delete, cloudCopy.removeFromDeviceTitle, cloudCopy.removeFromDeviceDesc, ['workplace', 'space', 'delete', 'remove', 'device']),
        row('delete-workplace-cloud', Icon.Delete, cloudCopy.deleteFromCloudAndDeviceTitle, cloudCopy.deleteFromCloudAndDeviceDesc, ['workplace', 'space', 'delete', 'cloud', 'device']),
      ] : []),
      row('sync-conflicts', Icon.Alert, conflictCopy.reviewRowTitle, conflictCopy.reviewRowSubtitleEmpty, ['sync', 'conflict', 'conflicts', 'cloud', 'review'], { action: 'onSyncConflicts', gate: 'cloudSync' }),
    ]),
    ...screen(hubSections.workplaces, 'onCaptureWorkspace', [
      row('capture-review', Icon.Zap, captureCopy.title, captureCopy.description, ['capture', 'review', 'transactions', 'automatic', 'matching'], {
        focusId: 'capture-review',
        hub: { testID: 'settings-capture-review', title: captureCopy.title, description: captureCopy.description },
      }),
    ]),
    ...screen(hubSections.preferences, 'onSpendingReminders', [
      row('spending-reminders', Icon.Notifications, s.notifications.title, s.notifications.description, ['notification', 'reminder', 'schedule', 'daily', 'weekly', 'spending', 'safe to spend', 'log transactions'], {
        focusId: 'notifications',
        hub: { testID: 'settings-spending-reminders' },
      }),
    ]),
    ...screen(CAPTURE, 'onCaptureWorkspace', [
      row('transaction-capture-enabled', Icon.Zap, captureCopy.captureTitle, captureCopy.captureDescription, ['capture', 'categorization', 'automatic', 'transactions', 'automation']),
      row('transaction-capture-review-queue', Icon.Tag, captureCopy.reviewOpenTitle, captureCopy.reviewHint, ['capture', 'review', 'categorize', 'uncategorized', 'transactions', 'category']),
      row('transaction-capture-suggestions', Icon.Zap, captureCopy.suggestionsTitle, captureCopy.suggestionsOverviewDescription, ['capture', 'matching', 'suggestions', 'defaults', 'merchant', 'category', 'rules']),
    ]),
    ...screen(CAPTURE, 'onCaptureWorkspace', [
      row('sms-settings', Icon.MessageSquare, captureCopy.smsTitle, me.smsReviewSettingsSearchDescription, ['sms', 'settings', 'import', 'messages', 'android', 'shortcuts', 'capture'], { ...NATIVE, gate: 'smsReviewAlerts' }),
      row(
        'transaction-capture-gmail',
        Icon.Mail,
        gmailCopy.title,
        gmailCopy.disconnected,
        ['gmail', 'email', 'google', 'mail', 'capture', 'connect'],
        { ...NATIVE, gate: 'gmailCapture' },
      ),
      row(
        'transaction-capture-gmail-background',
        Icon.History,
        gmailCopy.backgroundSetting,
        gmailCopy.backgroundDescription,
        ['gmail', 'email', 'background', 'checks', 'sync', 'capture'],
        { ...NATIVE, gate: 'gmailCaptureConnected' },
      ),
      row(
        'transaction-capture-gmail-auto',
        Icon.Zap,
        gmailCopy.automaticSetting,
        gmailCopy.automaticDescription,
        ['gmail', 'email', 'automatic', 'verified', 'capture', 'dns'],
        { ...NATIVE, gate: 'gmailCaptureConnected' },
      ),
      row(
        'transaction-capture-gmail-accounts',
        Icon.Document,
        gmailCopy.accountHelp,
        gmailCopy.accountHelpDescription,
        ['gmail', 'email', 'account', 'sender', 'recognition', 'matcher', 'rule'],
        { ...NATIVE, gate: 'gmailCaptureAccountHelp' },
      ),
    ]),
    ...screen(hubSections.preferences, 'onAppearance', [
      row('appearance', Icon.Palette, look.themeTitle, look.themeDesc, ['appearance', 'theme', 'dark mode', 'light mode', 'color'], {
        hub: { testID: 'settings-appearance', title: sec.appearance, description: hub.appearanceDescription },
      }),
      row('appearance-mode', Icon.Sliders, look.modeTitle, hubSections.modeSubtitle, ['appearance', 'theme', 'system', 'light', 'dark', 'mode'], { focusId: 'mode' }),
      row('typography', Icon.Sparkles, look.typographyTitle, look.typographyDesc, ['appearance', 'font', 'fonts', 'type', 'serif', 'sans']),
      row('wording', Icon.MessageSquare, look.wording.title, look.wording.desc, ['appearance', 'wording', 'tone', 'copy', 'style', 'friendly', 'playful', 'minimal', 'classic']),
      row('time-format', Icon.Clock, look.hourCycleTitle, look.hourCycleDesc, ['appearance', 'time', 'clock', '12 hour', '24 hour']),
    ]),
    ...screen(DISPLAY, 'onAppearance', [
      row('reduce-motion', Icon.Pause, s.reduceMotion.title, s.reduceMotion.description, ['appearance', 'display', 'options', 'reduce motion', 'animation', 'accessibility', 'motion']),
      row('compact-account-picker', Icon.Wallet, s.accountPicker.title, s.accountPicker.description, ['appearance', 'display', 'options', 'accounts', 'compact', 'picker']),
      row('account-statistics', Icon.BarChart, s.stats.title, s.stats.description, ['appearance', 'display', 'options', 'account', 'statistics', 'stats', 'monthly']),
      row('safe-to-spend-chart', Icon.TrendingUp, s.stsChart.title, s.stsChart.description, ['appearance', 'display', 'options', 'safe to spend', 'chart', 'projection']),
    ]),
    ...screen(hubSections.preferences, 'onPrivacy', [
      row('privacy-security', Icon.Shield, privacy.title, privacy.description, ['privacy', 'security', 'hide', 'balance'], {
        hub: { testID: 'settings-privacy-security', icon: Icon.ShieldCheck, title: sec.privacyAndSecurity, description: hub.privacySecurityDescription },
      }),
      row('widget-privacy', Icon.EyeOff, privacy.widgetPrivacyTitle, privacy.widgetPrivacyDesc, ['privacy', 'security', 'widget', 'hide']),
      row('app-lock', Icon.Lock, privacy.appLockTitle, privacy.appLockDesc, ['privacy', 'security', 'lock', 'passcode']),
    ]),
    ...screen(`${hubSections.yourAccount} · ${sec.documents}`, 'onPrivacyNotice', [
      row('privacy-notice', Icon.Document, privacyCopy.title, privacyCopy.subtitle, ['privacy', 'data', 'policy', 'analytics', 'backup', 'local', 'notice']),
    ]),
    ...screen(hubSections.data, 'onDataManagement', [
      row('data-management', Icon.Database, data.exportBtn, data.exportDesc, ['data', 'backup', 'export', 'save'], {
        focusId: 'data-export',
        hub: { testID: 'settings-data-management', title: sec.dataManagement, description: hub.dataManagementDescription },
      }),
      row('data-import', Icon.FolderOpen, data.importBtn, data.importDesc, ['data', 'restore', 'import', 'load']),
      row('audit-log', Icon.History, data.auditBtn, data.auditDesc, ['data', 'review', 'history', 'changes', 'audit']),
      row('share-format', Icon.Share, data.shareFormatTitle, data.shareFormatDesc, ['data', 'share', 'format', 'csv', 'text', 'markdown']),
    ]),
    ...screen(hubSections.data, 'onMaintenance', [
      row('maintenance', Icon.Wrench, s.maintenance.integrityBtn, s.maintenance.integrityDesc, ['maintenance', 'integrity', 'verify', 'repair', 'books', 'records'], {
        focusId: 'integrity',
        hub: { testID: 'settings-maintenance', title: sec.maintenanceAndReset, description: hub.maintenanceDescription },
      }),
      row('journal-balance-audit', Icon.Scale, s.maintenance.balanceAuditBtn, s.maintenance.balanceAuditDesc, ['maintenance', 'unbalanced', 'imbalanced', 'debit', 'credit', 'journal', 'import']),
      row('cleanup', Icon.Delete, s.danger.cleanupBtn, s.danger.cleanupDesc, ['maintenance', 'cleanup', 'purge', 'erase', 'deleted']),
      row('reset', Icon.Refresh, s.danger.resetBtn, s.danger.resetDesc, ['maintenance', 'reset', 'delete', 'start over']),
    ]),
    ...screen(hubSections.data, 'onAbout', [
      row('about-support', Icon.Info, sec.aboutAndSupport, hub.aboutSupportDescription, ['about', 'support', 'help', 'community', 'github', 'version', 'bug'], { hub: { testID: 'settings-about-support' } }),
      row('telegram', Icon.MessageCircle, s.community.telegramTitle, s.community.telegramDesc, ['about', 'support', 'telegram', 'community', 'chat']),
      row('release-notes', Icon.Document, s.community.releaseNotesTitle, s.community.releaseNotesDesc, ['release', 'changelog', 'updates', 'what changed', 'telegram']),
      row('play-store', Icon.Star, s.community.playStoreTitle, s.community.playStoreDesc, ['about', 'support', 'play store', 'rate', 'review']),
      row('github', Icon.Github, s.community.githubTitle, s.community.githubDesc, ['about', 'support', 'github', 'source', 'issues']),
      row('report-bug', Icon.Bug, hubSections.reportBugTitle, hubSections.reportBugDesc, ['about', 'support', 'bug', 'report', 'logs', 'crash']),
    ]),
    ...screen(
      CAPTURE,
      'onSmsSettings',
      [
        row('sms-automation-import', Icon.Zap, me.smsImportTitle, hub.smsAutoImportSearchDescription, ['sms', 'import', 'automatic', 'messages'], ANDROID),
        row('shortcut-sms-import', Icon.Zap, captureCopy.shortcutSms.captureToggleTitle, captureCopy.shortcutSms.captureToggleDescription, ['sms', 'shortcuts', 'disable', 'pause', 'bank texts'], { gate: 'shortcutSmsControl' }),
        row('sms-review-notifications', Icon.Notifications, me.smsReviewNotificationsTitle, me.smsReviewSettingsSearchDescription, ['sms', 'notification', 'review', 'alert', 'shortcuts'], { gate: 'smsReviewAlerts' }),
        row('sms-notification-details', Icon.Notifications, hub.smsNotificationDetailsTitle, hub.smsNotificationDetailsSearchDescription, ['sms', 'privacy', 'preview', 'amount', 'shortcuts'], { gate: 'smsReviewAlerts' }),
      ],
      NATIVE,
    ),
    ...screen(CAPTURE, 'onSmsInbox', [
      row('sms-inbox', Icon.Inbox, me.transactionInboxTitle, me.transactionInboxDesc, ['sms', 'inbox', 'messages', 'transactions']),
    ]),
  ];
}

const isOnPlatform = (entry: SettingsEntry) => {
  if (entry.platform === undefined) return true;
  if (entry.platform === 'native') return Platform.OS === 'ios' || Platform.OS === 'android';
  return entry.platform === Platform.OS;
};

const isGateOpen = (entry: SettingsEntry, capabilities: SettingsSearchCapabilities) =>
  entry.gate === undefined || capabilities[entry.gate];

type SettingsHubRow = Pick<SettingsEntry, 'id' | 'action'> &
  Required<Pick<SettingsEntry, 'icon' | 'title' | 'description'>> & { testID: string };

/** Main settings screen sections, in entry order, resolved for the active Wording preference. */
export function getSettingsHubSections(
  copyTone?: CopyToneId,
  capabilities: SettingsSearchCapabilities = DEFAULT_SETTINGS_SEARCH_CAPABILITIES,
): { header: string; rows: SettingsHubRow[] }[] {
  const sections: { header: string; rows: SettingsHubRow[] }[] = [];
  for (const entry of getSettingsEntries(copyTone)) {
    if (!entry.hub || !isOnPlatform(entry) || !isGateOpen(entry, capabilities)) continue;
    const { hub: h, section: header } = entry;
    const hubRow = {
      id: entry.id,
      action: entry.action,
      testID: h.testID,
      icon: h.icon ?? entry.icon,
      title: h.title ?? entry.title,
      description: h.description ?? entry.description,
    };
    const existing = sections.find(section => section.header === header);
    if (existing) existing.rows.push(hubRow);
    else sections.push({ header, rows: [hubRow] });
  }
  return sections;
}

export function createSettingsSearchCatalog(
  actions: SettingsActions,
  capabilities: SettingsSearchCapabilities = DEFAULT_SETTINGS_SEARCH_CAPABILITIES,
  copyTone?: CopyToneId,
): SettingsSearchItem[] {
  return getSettingsEntries(copyTone, capabilities.workplaceSync)
    .filter(
      entry => entry.searchable !== false && isOnPlatform(entry) && isGateOpen(entry, capabilities),
    )
    .map(({ action, hub: _hub, focusId, gate: _gate, ...entry }) => ({
      ...entry,
      focusId: focusId ?? entry.id,
      navigate: actions[action],
      searchableText: [entry.title, entry.description, entry.section, ...entry.keywords]
        .join(' ')
        .toLocaleLowerCase(),
    }));
}

export function filterSettingsSearchItems(
  items: SettingsSearchItem[],
  query: string,
): SettingsSearchItem[] {
  const queryTerms = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (queryTerms.length === 0) return [];

  return items
    .filter(item => queryTerms.every(term => item.searchableText.includes(term)))
    .map((item, index) => {
      const title = item.title.toLocaleLowerCase();
      const titleRank = queryTerms.every(term => title.includes(term)) ? 0 : 1;
      return { item, index, titleRank };
    })
    .sort((a, b) => a.titleRank - b.titleRank || a.index - b.index)
    .map(entry => entry.item);
}
