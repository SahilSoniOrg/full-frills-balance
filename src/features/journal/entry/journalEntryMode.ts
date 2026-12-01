import { AppConfig } from '@/src/constants/app-config';
import { createLiveCopyProxy } from '@/src/constants/copy/copyTypes';
import type { JournalEntryScreenMode } from './journalEntryPresentation';
import { Icon, type IconName } from '@/src/types/domainIcons';

export type JournalEntryModeOption = {
  id: JournalEntryScreenMode;
  label: string;
  subtitle: string;
  bestFor: string;
  recommended?: boolean;
  icon: IconName;
};

export const JOURNAL_ENTRY_MODE_OPTIONS: readonly JournalEntryModeOption[] = [
  createLiveCopyProxy(() => ({
    id: 'basic',
    ...AppConfig.strings.journal.entryModes.basic,
    recommended: true,
    icon: Icon.Zap,
  })),
  createLiveCopyProxy(() => ({
    id: 'allocation',
    ...AppConfig.strings.journal.entryModes.allocation,
    icon: Icon.PieChart,
  })),
  createLiveCopyProxy(() => ({
    id: 'expert',
    ...AppConfig.strings.journal.entryModes.expert,
    icon: Icon.Scale,
  })),
  createLiveCopyProxy(() => ({
    id: 'batch',
    ...AppConfig.strings.journal.entryModes.batch,
    icon: Icon.Hierarchy,
  })),
];
