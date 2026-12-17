import {
  AppIcon,
  AppText,
  Badge,
  Icon,
  IconTile,
  ListGroup,
  ListRow,
  PersonAvatar,
  PressScaleTouchable,
} from '@/src/components/core';
import { DisclosureChevron } from '@/src/components/core/DisclosureChevron';
import { ModalBackdrop } from '@/src/components/overlays/ModalBackdrop';
import { coveredInteractionProps } from '@/src/components/shared/coveredInteractionProps';
import {
  AppConfig,
  ElevationLevels,
  getElevationStyle,
  Shape,
  Size,
  Spacing,
} from '@/src/constants';
import { CLOUD_ACCOUNT_STRINGS as cloudStrings } from '@/src/constants/copy/domains/cloudAccountStrings';
import {
  cloudAuthService,
  isSyncError,
  isSupabaseConfigured,
  listLocalWorkplacesWithSyncState,
  type ActiveCloudWorkplace,
} from '@/src/services/sync';
import type { Session } from '@supabase/supabase-js';
import { transactionCaptureStrings } from '@/src/constants/copy/domains/transactionCaptureStrings';
import { useWorkplace } from '@/src/contexts/WorkplaceContext';
import { useCopyTone } from '@/src/hooks/useCopyTone';
import { useObservable } from '@/src/hooks/useObservable';
import {
  useGlobalSyncStatus,
  retrySyncStatusObservation,
  syncHealthLabel,
  type WorkplaceSyncStatusSummary,
} from '@/src/hooks/useSyncStatus';
import { useTheme } from '@/src/hooks/use-theme';
import { globalSyncLabel } from '@/src/hooks/syncStatusPresentation';
import { syncProjectionCopy } from '@/src/constants/copy/domains/syncProjection';
import {
  MultipleWorkplacesProvider,
  usePrimaryNavigation,
} from '@/src/navigation/primaryNavigation';
import { workplaceService } from '@/src/services/WorkplaceService';
import { parseIconName, type IconName } from '@/src/types/domainIcons';
import type { WorkplaceId } from '@/src/types/ids';
import { getReadableColor } from '@/src/design-system/colorMath';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { useGlobalSearchParams, usePathname, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { NavigationDrawerFrame } from './primaryNavigationPresentation';

export interface NavigationWorkplace {
  id: WorkplaceId;
  name: string;
  icon?: IconName;
}

export interface NavigationDrawerProps {
  children: ReactNode;
}

function currentRouteHref(pathname: string, params: Record<string, unknown>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (typeof value === 'string') query.append(key, value);
    else if (Array.isArray(value)) {
      for (const item of value) {
        if (typeof item === 'string') query.append(key, item);
      }
    }
  }
  const search = query.toString();
  return search ? `${pathname}?${search}` : pathname;
}

type NavSection = {
  label: string;
  items: {
    id: string;
    label: string;
    icon: IconName;
    onPress: () => void;
    accent?: 'asset' | 'primary';
    tone?: 'default' | 'utility';
  }[];
};

function getNavSections(): NavSection[] {
  const navCopy = AppConfig.strings.navigation;
  const settingsCopy = AppConfig.strings.settings;
  return [
    {
      label: navCopy.exploreSection,
      items: [
        {
          id: 'reports',
          label: AppConfig.strings.reportsV2.title,
          icon: Icon.PieChart,
          onPress: AppNavigation.toReportsV2,
          accent: 'asset' as const,
        },
        {
          id: 'review',
          label: AppConfig.strings.dashboard.hub.title,
          icon: Icon.Sparkles,
          onPress: AppNavigation.toHub,
          accent: 'primary' as const,
        },
      ],
    },
    {
      label: navCopy.transactionsSection,
      items: [
        {
          id: 'capture-review',
          label: transactionCaptureStrings.title,
          icon: Icon.Zap,
          onPress: AppNavigation.toCaptureWorkspace,
        },
      ],
    },
    {
      label: navCopy.personalSection,
      items: [
        {
          id: 'appearance',
          label: settingsCopy.sections.appearance,
          icon: Icon.Palette,
          onPress: AppNavigation.toAppearanceSettings,
        },
        {
          id: 'spending-reminders',
          label: settingsCopy.notifications.title,
          icon: Icon.Notifications,
          onPress: AppNavigation.toSpendingReminderSettings,
        },
      ],
    },
    {
      label: navCopy.deviceSection,
      items: [
        {
          id: 'inbox',
          label: settingsCopy.personalization.transactionInboxTitle,
          icon: Icon.Inbox,
          onPress: AppNavigation.toTransactionInbox,
          tone: 'utility' as const,
        },
      ],
    },
  ];
}

export function NavigationDrawer({ children }: NavigationDrawerProps) {
  useCopyTone();
  const copy = AppConfig.strings.navigation;
  const settingsCopy = AppConfig.strings.settings;
  const workplace = useWorkplace();
  const globalSync = useGlobalSyncStatus();
  const primaryNav = usePrimaryNavigation();
  if (!primaryNav) {
    throw new Error('NavigationDrawer must be used within PrimaryNavigationProvider');
  }
  const { drawerVisible, openDrawer, closeDrawer: closePrimaryDrawer, userName } = primaryNav;
  const { data: workplaceRows = [] } = useObservable(
    () => workplaceService.observeAllWorkplaces(),
    [],
    [],
  );
  const workplaces: NavigationWorkplace[] = workplaceRows.map(item => ({
    id: item.id,
    name: item.name,
    icon: parseIconName(item.icon, Icon.Briefcase),
  }));
  const activeWorkplace: NavigationWorkplace = {
    id: workplace.activeWorkplace.id,
    name: workplace.activeWorkplace.name,
    icon: parseIconName(workplace.activeWorkplace.icon, Icon.Briefcase),
  };
  const isSwitching = workplace.isSwitchingWorkplace;
  const canSwipeOpen =
    primaryNav.activeRouteName === 'index' &&
    !primaryNav.selectionModeActive &&
    primaryNav.drawerSwipePermission === true;
  const error = workplace.workplaceSwitchError;
  const router = useRouter();
  const pathname = usePathname();
  const globalParams = useGlobalSearchParams();
  const origin = currentRouteHref(pathname, globalParams);
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const [selectorOpen, setSelectorOpen] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [cloudSpaces, setCloudSpaces] = useState<ActiveCloudWorkplace[]>([]);
  const [cloudLoading, setCloudLoading] = useState(false);
  const [sessionKnown, setSessionKnown] = useState(false);
  const [cloudRefresh, setCloudRefresh] = useState(0);
  const [cloudError, setCloudError] = useState<'revoked' | 'load_failed' | null>(null);
  useEffect(() => {
    if (!drawerVisible || !isSupabaseConfigured()) return;
    let active = true;
    let generation = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = async () => {
      const request = ++generation;
      setCloudLoading(true);
      setSessionKnown(false);
      setCloudSpaces([]);
      setCloudError(null);
      try {
        const current = await cloudAuthService.getSession();
        if (!active || request !== generation) return;
        setCloudError(null);
        setSession(current);
        setSessionKnown(true);
        if (!current) {
          setCloudSpaces([]);
          return;
        }
        const [cloud, local] = await Promise.all([
          cloudAuthService.listCloudWorkplaces(),
          listLocalWorkplacesWithSyncState(),
        ]);
        if (!active || request !== generation) return;
        const ids = new Set(local.map(item => item.cloudWorkplaceId).filter(Boolean));
        setCloudSpaces(
          cloud.workplaces.filter(
            (item): item is ActiveCloudWorkplace =>
              item.lifecycleStatus === 'active' && !ids.has(item.workplaceId),
          ),
        );
      } catch (cause) {
        if (active && request === generation)
          setCloudError(isSyncError(cause, 'installation_revoked') ? 'revoked' : 'load_failed');
      } finally {
        if (active && request === generation) setCloudLoading(false);
      }
    };
    void refresh();
    const unsubscribe = cloudAuthService.subscribeToAuthStateChange?.(() => {
      generation++;
      setSessionKnown(false);
      setCloudSpaces([]);
      setCloudLoading(true);
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void refresh(), 0);
    });
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
      unsubscribe?.();
    };
  }, [drawerVisible, cloudRefresh]);
  const [selectorPosition, setSelectorPosition] = useState<{
    top: number;
    left: number;
    width: number;
  } | null>(null);
  const surfaceRef = useRef<View>(null);
  const selectorAnchorRef = useRef<View>(null);
  const selectorRequestRef = useRef(0);
  const drawerVisibleRef = useRef(drawerVisible);
  const activeIdRef = useRef(activeWorkplace.id);
  const drawerWidth = Math.min(width * 0.88, AppConfig.layout.popupModalMaxWidth);
  const selectorMaxHeight = Math.max(
    Size.touchTargetLg * 3,
    Math.min(Size.touchTargetLg * 7.5, height * 0.45 - insets.bottom),
  );

  useEffect(() => {
    drawerVisibleRef.current = drawerVisible;
    if (!drawerVisible) selectorRequestRef.current += 1;
  }, [drawerVisible]);

  const closeDrawer = useCallback(() => {
    setSelectorOpen(false);
    closePrimaryDrawer();
  }, [closePrimaryDrawer]);

  if (!drawerVisible && selectorOpen) {
    setSelectorOpen(false);
  }

  const dismiss = useCallback(() => {
    if (selectorOpen) setSelectorOpen(false);
    else closeDrawer();
  }, [closeDrawer, selectorOpen]);

  useEffect(() => {
    if (!drawerVisible) {
      activeIdRef.current = activeWorkplace.id;
      return;
    }
    if (isSwitching || activeIdRef.current === activeWorkplace.id) return;
    activeIdRef.current = activeWorkplace.id;
    setSelectorOpen(false);
    AccessibilityInfo.announceForAccessibility(copy.workplaceNowActive(activeWorkplace.name));
  }, [activeWorkplace.id, activeWorkplace.name, isSwitching, drawerVisible, copy]);

  const runNavigationAction = (action: () => void) => {
    closeDrawer();
    action();
  };

  const onSwitchWorkplace = (id: WorkplaceId) => {
    void workplace.setWorkplaceId(id);
  };

  const toggleSelector = () => {
    if (selectorOpen) {
      selectorRequestRef.current += 1;
      setSelectorOpen(false);
      return;
    }

    const requestId = ++selectorRequestRef.current;
    selectorAnchorRef.current?.measureInWindow((x, y, anchorWidth, anchorHeight) => {
      if (selectorRequestRef.current !== requestId || !drawerVisibleRef.current) return;
      surfaceRef.current?.measureInWindow((surfaceX, surfaceY) => {
        if (selectorRequestRef.current !== requestId || !drawerVisibleRef.current) return;
        setSelectorPosition({
          top: y - surfaceY + anchorHeight + Spacing.sm,
          left: x - surfaceX,
          width: anchorWidth,
        });
        setSelectorOpen(true);
      });
    });
  };

  const switchError = error ? (
    <AppText
      variant="caption"
      style={[styles.status, { color: theme.error }]}
      accessibilityRole="alert"
    >
      {error}
    </AppText>
  ) : null;

  const attention =
    globalSync.observation === 'error' ||
    globalSync.hasAuthRequired ||
    globalSync.hasAnyError ||
    globalSync.totalIssueCount > 0;
  const accountStatus = globalSyncLabel(globalSync);
  const statusCopy = syncProjectionCopy();

  const drawerContent = (
    <View
      ref={surfaceRef}
      testID="navigation-drawer-surface"
      style={styles.surface}
      accessibilityViewIsModal={drawerVisible}
      accessibilityElementsHidden={isSwitching}
      importantForAccessibility={isSwitching ? 'no-hide-descendants' : 'auto'}
    >
      {selectorOpen ? (
        <ModalBackdrop
          style={[styles.selectorBackdrop, { backgroundColor: theme.overlay }]}
          onPress={() => setSelectorOpen(false)}
        />
      ) : null}
      <View
        {...coveredInteractionProps(selectorOpen)}
        style={[
          styles.header,
          {
            backgroundColor: theme.surface,
            paddingTop: insets.top + Spacing.sm,
            paddingLeft: insets.left + Spacing.lg,
            paddingRight: insets.right + Spacing.lg,
          },
        ]}
      >
        <PressScaleTouchable
          style={styles.profileHeader}
          testID="navigation-drawer-profile-trigger"
          accessibilityRole="button"
          accessibilityLabel={`Profile: ${userName}`}
          onPress={() => runNavigationAction(AppNavigation.toPersonalizationSettings)}
        >
          <PersonAvatar name={userName} />
          <View style={styles.profileName}>
            <AppText variant="bodySmall" weight="medium" numberOfLines={1}>
              {userName}
            </AppText>
            <AppText
              variant="caption"
              numberOfLines={1}
              style={{ color: session && attention ? theme.warning : theme.textSecondary }}
            >
              {!isSupabaseConfigured()
                ? cloudStrings.drawerLocalAccountHint
                : !sessionKnown
                  ? (cloudError ?? statusCopy.checking)
                  : session
                    ? [session.user.email, accountStatus].filter(Boolean).join(' · ')
                    : cloudStrings.drawerLocalAccountHint}
            </AppText>
          </View>
        </PressScaleTouchable>
        <PressScaleTouchable
          testID="navigation-drawer-close"
          pressScale="subtle"
          onPress={closeDrawer}
          accessibilityRole="button"
          accessibilityLabel={copy.closeDrawer}
          style={styles.closeButton}
        >
          <AppIcon name={Icon.Close} size={Size.iconSm} color={theme.textSecondary} />
        </PressScaleTouchable>
      </View>

      <View style={styles.drawerBody}>
        <ScrollView
          testID="navigation-drawer-scroll"
          style={styles.scroll}
          contentContainerStyle={[
            styles.scrollContent,
            {
              paddingLeft: insets.left + Spacing.sm,
              paddingRight: insets.right + Spacing.sm,
            },
          ]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator
          nestedScrollEnabled
          bounces
        >
          <View
            style={[
              styles.workplaceSection,
              {
                paddingLeft: Spacing.lg - Spacing.sm,
                paddingRight: Spacing.lg - Spacing.sm,
              },
            ]}
          >
            <AppText
              variant="overline"
              color="secondary"
              contrastOn={theme.surface}
              accessibilityRole="header"
              style={styles.workplaceSectionTitle}
            >
              {copy.workplaceSection}
            </AppText>
            <View ref={selectorAnchorRef} collapsable={false}>
              <PressScaleTouchable
                pressScale="subtle"
                onPress={toggleSelector}
                disabled={isSwitching}
                accessibilityRole="button"
                accessibilityLabel={[
                  copy.activeWorkplace(activeWorkplace.name),
                  globalSync.byWorkplace.get(activeWorkplace.id)
                    ? syncHealthLabel(globalSync.byWorkplace.get(activeWorkplace.id)!.health)
                    : null,
                ]
                  .filter(Boolean)
                  .join(', ')}
                accessibilityHint={copy.chooseWorkplaceHint}
                testID="navigation-drawer-workplace-trigger"
                accessibilityState={{ expanded: selectorOpen, disabled: isSwitching }}
                style={[
                  styles.workplaceButton,
                  { backgroundColor: theme.surfaceSecondary, borderColor: theme.border },
                ]}
              >
                <View style={[styles.workplaceIcon, { backgroundColor: theme.primaryLight }]}>
                  <AppIcon
                    name={activeWorkplace.icon ?? Icon.Briefcase}
                    size={Size.iconSm}
                    color={getReadableColor(theme.primary, theme.primaryLight, 3)}
                  />
                </View>
                <AppText
                  variant="body"
                  weight="semibold"
                  numberOfLines={2}
                  style={styles.workplaceName}
                >
                  {activeWorkplace.name}
                </AppText>
                {(() => {
                  const activeSync = globalSync.byWorkplace.get(activeWorkplace.id);
                  if (!activeSync || activeSync.health === 'local_only') return null;
                  if (activeSync.totalIssueCount > 0) {
                    return (
                      <Badge
                        variant="warning"
                        size="sm"
                        accessibilityLabel={syncHealthLabel(activeSync.health)}
                        testID="drawer-active-sync-issues"
                      >
                        {activeSync.totalIssueCount}
                      </Badge>
                    );
                  }
                  if (
                    activeSync.health === 'installation_revoked' ||
                    activeSync.health === 'owner_unknown' ||
                    activeSync.health === 'auth_required' ||
                    activeSync.health === 'error' ||
                    activeSync.health === 'deletion_pending' ||
                    activeSync.health === 'cloud_expired'
                  ) {
                    return <AppIcon name={Icon.Alert} size={Size.iconSm} color={theme.warning} />;
                  }
                  return <AppIcon name={Icon.Refresh} size={Size.xs} color={theme.textSecondary} />;
                })()}
                <DisclosureChevron
                  expanded={selectorOpen}
                  size={Size.sm}
                  color={theme.textSecondary}
                />
              </PressScaleTouchable>
            </View>
            {!selectorOpen && switchError}
            {!selectorOpen ? (
              <ListGroup variant="plain" dividerInset="none">
                <ListRow
                  icon={Icon.Settings}
                  title={settingsCopy.sections.workplace}
                  tone="utility"
                  level={1}
                  chevron={false}
                  disabled={isSwitching}
                  onPress={() => runNavigationAction(() => AppNavigation.toManageSpaces())}
                />
              </ListGroup>
            ) : null}
          </View>

          <View {...coveredInteractionProps(selectorOpen)} style={styles.navSections}>
            {getNavSections().map(section => (
              <ListGroup
                key={section.label}
                variant="plain"
                header={section.label}
                items={section.items.map(item => ({
                  id: item.id,
                  title: item.label,
                  icon: item.accent ? undefined : item.icon,
                  leading: item.accent ? (
                    <IconTile icon={item.icon} tint={item.accent} size="md" />
                  ) : undefined,
                  onPress: () => runNavigationAction(item.onPress),
                  chevron: !!item.accent,
                  tone: item.tone,
                }))}
              />
            ))}
          </View>
        </ScrollView>

        <View
          style={[
            styles.footer,
            {
              backgroundColor: theme.surface,
              borderTopColor: theme.border,
              paddingLeft: insets.left + Spacing.sm,
              paddingRight: insets.right + Spacing.sm,
              paddingBottom: insets.bottom + Spacing.md,
            },
          ]}
          {...coveredInteractionProps(selectorOpen)}
        >
          <ListGroup variant="plain" dividerInset="none">
            <ListRow
              title={copy.allSettings}
              leading={<IconTile icon={Icon.Settings} tint="primary" size="md" />}
              onPress={() => runNavigationAction(AppNavigation.toSettings)}
              testID="navigation-drawer-all-settings"
            />
          </ListGroup>
        </View>
      </View>
      {selectorOpen && selectorPosition ? (
        <ScrollView
          style={[
            styles.selector,
            getElevationStyle(theme, 'lg'),
            {
              backgroundColor: theme.surface,
              left: selectorPosition.left,
              top: selectorPosition.top,
              width: selectorPosition.width,
              maxHeight: selectorMaxHeight,
            },
          ]}
          contentContainerStyle={{ paddingVertical: Spacing.sm }}
          keyboardShouldPersistTaps="handled"
          nestedScrollEnabled
        >
          {workplaces.length > 0 && (
            <View
              accessible
              accessibilityRole="radiogroup"
              accessibilityLabel={copy.workplacesGroup}
            >
              <ListGroup variant="plain" dividerInset="none">
                {workplaces.map(workplace => {
                  const checked = workplace.id === activeWorkplace.id;
                  const syncStatus: WorkplaceSyncStatusSummary | undefined =
                    globalSync.byWorkplace.get(workplace.id);
                  const hasAttention =
                    syncStatus &&
                    (syncStatus.health === 'conflicted' ||
                      syncStatus.health === 'validation_failed' ||
                      syncStatus.health === 'installation_revoked' ||
                      syncStatus.health === 'owner_unknown' ||
                      syncStatus.health === 'auth_required' ||
                      syncStatus.health === 'error' ||
                      syncStatus.health === 'deletion_pending' ||
                      syncStatus.health === 'cloud_expired');
                  return (
                    <ListRow
                      key={workplace.id}
                      icon={workplace.icon ?? Icon.Briefcase}
                      title={workplace.name}
                      chevron={false}
                      disabled={isSwitching}
                      onPress={() => {
                        if (checked) return;
                        setSelectorOpen(false);
                        onSwitchWorkplace(workplace.id);
                      }}
                      accessibilityRole="radio"
                      accessibilityLabel={
                        syncStatus
                          ? `${workplace.name}, ${syncHealthLabel(syncStatus.health)}`
                          : workplace.name
                      }
                      accessibilityHint={
                        checked
                          ? copy.currentWorkplaceHint
                          : copy.switchToWorkplaceHint(workplace.name)
                      }
                      accessibilityState={{ checked, disabled: isSwitching }}
                      trailing={
                        <View style={styles.selectorTrailing}>
                          {syncStatus && syncStatus.totalIssueCount > 0 ? (
                            <Badge variant="warning" size="sm">
                              {syncStatus.totalIssueCount}
                            </Badge>
                          ) : hasAttention ? (
                            <AppIcon name={Icon.Alert} size={Size.iconSm} color={theme.warning} />
                          ) : syncStatus?.isSynced ? (
                            <AppIcon
                              name={Icon.Refresh}
                              size={Size.xs}
                              color={theme.textSecondary}
                            />
                          ) : null}
                          {checked ? (
                            <AppIcon
                              name={Icon.Check}
                              size={Size.iconSm}
                              color={getReadableColor(theme.primary, theme.surface, 3)}
                            />
                          ) : null}
                        </View>
                      }
                    />
                  );
                })}
              </ListGroup>
            </View>
          )}
          {session && cloudSpaces.length > 0 && (
            <ListGroup variant="plain" header={cloudStrings.drawerAvailableInCloud}>
              {cloudSpaces
                .filter(space => !workplaces.some(local => local.id === space.workplaceId))
                .map(space => (
                  <ListRow
                    key={space.workplaceId}
                    title={space.name}
                    subtitle={space.defaultCurrencyCode}
                    disabled={isSwitching}
                    onPress={() =>
                      runNavigationAction(() => AppNavigation.toManageSpaces(space.workplaceId))
                    }
                    testID={`navigation-drawer-cloud-${space.workplaceId}`}
                  />
                ))}
            </ListGroup>
          )}
          {cloudLoading && <AppText variant="caption">{statusCopy.checking}</AppText>}
          {cloudError === 'revoked' && <ListRow title={cloudStrings.installationRevokedError} />}
          {cloudError === 'load_failed' && (
            <ListRow
              title={cloudStrings.cloudLoadFailed}
              subtitle={statusCopy.retry}
              onPress={() => setCloudRefresh(value => value + 1)}
            />
          )}
          {globalSync.observation === 'error' && (
            <ListRow
              title={statusCopy.unavailable}
              subtitle={statusCopy.retry}
              onPress={retrySyncStatusObservation}
            />
          )}
          {switchError}
          <View
            style={[
              styles.selectorActions,
              workplaces.length > 1 && {
                borderTopWidth: StyleSheet.hairlineWidth,
                borderTopColor: theme.border,
                marginTop: Spacing.sm,
                paddingTop: Spacing.sm,
              },
            ]}
          >
            <ListGroup variant="plain" dividerInset="none">
              <ListRow
                icon={Icon.Plus}
                title={settingsCopy.workplacePicker.create}
                subtitle={settingsCopy.workplacePicker.createSubtitle}
                chevron={false}
                disabled={isSwitching}
                onPress={() =>
                  runNavigationAction(() =>
                    AppNavigation.toAddWorkplace({
                      context: 'existing_workplace_entry',
                      origin,
                    }),
                  )
                }
                testID="navigation-drawer-create-workplace"
              />
              <ListRow
                icon={Icon.Save}
                title={settingsCopy.workplacePicker.import}
                subtitle={settingsCopy.workplacePicker.importSubtitle}
                chevron={false}
                disabled={isSwitching}
                onPress={() =>
                  runNavigationAction(() => {
                    router.push({
                      pathname: '/onboarding',
                      params: { journey: 'settings_restore' },
                    });
                  })
                }
              />
            </ListGroup>
          </View>
        </ScrollView>
      ) : null}
    </View>
  );

  return (
    <MultipleWorkplacesProvider value={workplaceRows.length > 1}>
      <NavigationDrawerFrame
        open={drawerVisible}
        onOpen={() => {
          if (!drawerVisible) openDrawer();
        }}
        onClose={() => {
          if (drawerVisible) closeDrawer();
        }}
        onRequestClose={dismiss}
        // Closing remains available whenever the drawer itself can accept gestures;
        // pager blockers apply only to opening from the underlying page.
        swipeEnabled={(drawerVisible || canSwipeOpen) && !selectorOpen && !isSwitching}
        // Opening is Dashboard-only; its right swipe can start anywhere.
        // The native pager yields to this pan until its direction is resolved.
        swipeEdgeWidth={width}
        drawerStyle={{ ...styles.drawer, width: drawerWidth, backgroundColor: theme.surface }}
        drawerContent={drawerContent}
      >
        {children}
      </NavigationDrawerFrame>
    </MultipleWorkplacesProvider>
  );
}

const styles = StyleSheet.create({
  surface: { flex: 1, position: 'relative' },
  drawer: {
    borderTopRightRadius: Shape.radius.xxl,
    borderBottomRightRadius: Shape.radius.xxl,
    overflow: 'hidden',
    elevation: ElevationLevels.selection,
  },
  selectorBackdrop: {
    zIndex: 10,
    elevation: ElevationLevels.lg,
  },
  header: {
    minHeight: Size.touchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    zIndex: 1,
    flexShrink: 0,
  },
  profileHeader: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  profileName: { flex: 1 },
  closeButton: {
    width: Size.touchTarget,
    height: Size.touchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  workplaceSection: {
    position: 'relative',
    zIndex: 20,
    elevation: ElevationLevels.selection,
  },
  workplaceSectionTitle: {
    marginTop: Spacing.sm,
    marginBottom: Spacing.sm,
    paddingHorizontal: Spacing.sm,
  },
  workplaceButton: {
    minHeight: Size.touchTargetLg + Spacing.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: Shape.radius.lg,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
  },
  workplaceIcon: {
    width: Size.xl,
    height: Size.xl,
    borderRadius: Shape.radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  workplaceName: { flex: 1 },
  selector: {
    position: 'absolute',
    flexGrow: 0,
    borderRadius: Shape.radius.lg,
    zIndex: 30,
  },
  selectorActions: { gap: Spacing.xs },
  selectorTrailing: { flexDirection: 'row', alignItems: 'center', gap: Spacing.xs },
  status: { marginTop: Spacing.xs, marginHorizontal: Spacing.sm },
  drawerBody: { flex: 1, minHeight: 0, zIndex: 1 },
  scroll: { flex: 1, minHeight: 0 },
  scrollContent: { paddingTop: Spacing.sm, paddingBottom: Spacing.md, gap: Spacing.md },
  navSections: { gap: Spacing.md },
  footer: {
    flexShrink: 0,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: Spacing.sm,
  },
});
