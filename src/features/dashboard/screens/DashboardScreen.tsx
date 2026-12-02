import type { JournalEntryListRef } from '@/src/components/journal/JournalEntryListView';
import type { TabScreenChrome } from '@/src/components/layout/screenChrome';
import { getCopyCatalog } from '@/src/constants';
import { useAppReady } from '@/src/contexts/app-shell/appReady';
import { useWorkplace } from '@/src/contexts/WorkplaceContext';
import { DashboardHeaderActions } from '@/src/features/dashboard/components/DashboardHeaderActions';
import { DashboardScreenView } from '@/src/features/dashboard/components/DashboardScreenView';
import { useDashboardViewModel } from '@/src/features/dashboard/hooks/useDashboardViewModel';
import { useCopyTone } from '@/src/hooks/useCopyTone';
import { useProfilePrefs } from '@/src/hooks/useProfilePrefs';
import { useSmsPrefs } from '@/src/hooks/useSmsPrefs';
import { useShortcutSmsStatus } from '@/src/hooks/useShortcutSmsStatus';
import { useInsightPatterns } from '@/src/hooks/useInsightPatterns';
import { useSupplementalInsights } from '@/src/hooks/useSupplementalInsights';
import { useUnreadSmsCount } from '@/src/hooks/useUnreadSmsCount';
import {
  usePrimaryPageActive,
  usePrimaryPageNavigation,
} from '@/src/navigation/primaryPageNavigation';
import { analytics } from '@/src/services/analytics';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { useScrollToTop, useIsFocused } from 'expo-router';
import { useEffect, useMemo, useRef } from 'react';
import { Platform } from 'react-native';

interface GlobalBootState {
  __BOOT_START_TIME__?: number;
  __HAS_MOUNTED_BEFORE__?: boolean;
}

function trackDashboardFirstPaint() {
  const globalState = globalThis as unknown as GlobalBootState;
  const startTime = globalState.__BOOT_START_TIME__;
  if (!startTime) return;
  const duration = performance.now() - startTime;
  const isColdBoot = !globalState.__HAS_MOUNTED_BEFORE__;
  globalState.__HAS_MOUNTED_BEFORE__ = true;
  analytics.track('first_paint', {
    duration_ms: Math.round(duration),
    is_cold_boot: isColdBoot,
  });
  globalState.__BOOT_START_TIME__ = undefined;
}

function DashboardScreen() {
  const { copyTone } = useCopyTone();
  const isFocused = useIsFocused();
  const isActive = usePrimaryPageActive('dashboard');
  const setPageSwipeLock = usePrimaryPageNavigation()?.setPageSwipeLock;
  const vm = useDashboardViewModel();
  const { userName } = useProfilePrefs();
  const { workplaceId } = useWorkplace();
  const { isAppReady } = useAppReady();
  const { isAutomaticSmsImportEnabled } = useSmsPrefs();
  const { isImportActive: isShortcutImportActive } = useShortcutSmsStatus(isActive);
  const { data: insights } = useInsightPatterns(workplaceId, { enabled: isAppReady && isActive });
  const supplementalInsights = useSupplementalInsights(workplaceId, false, isActive);
  const { data: unreadSmsCount } = useUnreadSmsCount(workplaceId, isActive);
  const listRef = useRef<JournalEntryListRef>(null);
  const isBlockingSheetOpen =
    vm.explanationModalState.visible || vm.legendModalState.selectedItem !== null;
  useEffect(() => {
    const lockId = 'dashboard-sheet';
    setPageSwipeLock?.(lockId, isBlockingSheetOpen);
    return () => setPageSwipeLock?.(lockId, false);
  }, [isBlockingSheetOpen, setPageSwipeLock]);

  const insightCount = (insights?.length || 0) + supplementalInsights.length;

  const onSmsPress =
    (unreadSmsCount ?? 0) > 0 ||
    (Platform.OS === 'android' && isAutomaticSmsImportEnabled) ||
    isShortcutImportActive
      ? AppNavigation.toTransactionInbox
      : undefined;

  useEffect(() => {
    if (isFocused) trackDashboardFirstPaint();
  }, [isFocused]);

  useScrollToTop(listRef);

  const { selectionChrome } = vm.recentJournalEntries;
  const chrome = useMemo<TabScreenChrome>(
    () => ({
      kind: 'tab',
      screenTitle: getCopyCatalog(copyTone).ui.dashboard.greeting(userName),
      headerActions: (
        <DashboardHeaderActions
          onSearchPress={AppNavigation.toJournalSearch}
          onReviewPress={AppNavigation.toHub}
          insightCount={insightCount}
          onSmsPress={onSmsPress}
          unreadSmsCount={unreadSmsCount || 0}
        />
      ),
      selection: selectionChrome,
    }),
    [insightCount, onSmsPress, unreadSmsCount, userName, selectionChrome, copyTone],
  );

  return <DashboardScreenView {...vm} listRef={listRef} chrome={chrome} />;
}

export default DashboardScreen;
