import { isSupabaseConfigured } from '@/src/services/sync';
import { CLOUD_ACCOUNT_STRINGS } from '@/src/constants/copy/domains/cloudAccountStrings';
import { ONBOARDING_STRINGS } from '@/src/constants/copy/domains/onboardingStrings';
import { SetupCloudRestoreSection } from './SetupCloudRestoreSection';
import { AppButton, AppText, ListGroup, ListRow } from '@/src/components/core';
import { useAfterDismiss } from '@/src/components/overlays/useAfterDismiss';
import { AppConfig, Spacing } from '@/src/constants';
import { CenteredHeading } from '@/src/components/shared/CenteredHeading';
import { Box, Stack } from '@/src/design-system';
import { importRegistry } from '@/src/services/import';
import { toast } from '@/src/services/feedback/alerts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import {
  forgetAllPreparedRestores,
  keepPreparedRestores,
  pickAndPrepareRestore,
  selectPreparedRestoreSources,
} from './pickRestoreSource';
import {
  RestoreWorkplaceSelectionSheet,
  type RestoreWorkplaceCandidate,
} from './RestoreWorkplaceSelectionSheet';
import type { RestoreSourceOutput } from './setupTypes';
import {
  e2ePrepareRestoreSelection,
  e2eRestoreSelectionSources,
} from '@/src/testing/fixtures/restoreSelectionE2e';

type PendingRestoreSelection = {
  readonly sources: readonly RestoreSourceOutput[];
  readonly workplaces: readonly RestoreWorkplaceCandidate[];
  readonly selectedIndexes: readonly number[];
};

function restoreCandidates(
  sources: readonly RestoreSourceOutput[],
): readonly RestoreWorkplaceCandidate[] {
  return sources.map((source, index) => ({
    name: source.facts.workplace.name ?? `Workplace ${index + 1}`,
    currency: source.facts.workplace.defaultCurrencyCode ?? '',
    accounts: source.stats?.accounts,
    categories: source.stats?.categories,
    journals: source.stats?.journals,
  }));
}

function pendingSelection(sources: readonly RestoreSourceOutput[]): PendingRestoreSelection {
  const workplaces = restoreCandidates(sources);
  return {
    sources,
    workplaces,
    selectedIndexes: workplaces.map((_, index) => index),
  };
}

export function RestoreSourceSlice({
  isCompleting,
  onContinue,
  showCloudRestore = true,
  candidateName,
  onCreateWorkplace,
  onBusyChange,
}: {
  readonly isCompleting: boolean;
  readonly onContinue: (sources: readonly RestoreSourceOutput[]) => void;
  readonly showCloudRestore?: boolean;
  readonly candidateName?: string;
  readonly onCreateWorkplace?: () => void;
  readonly onBusyChange?: (busy: boolean) => void;
}) {
  const otherFormats = useMemo(
    () => importRegistry.getAll().filter(plugin => plugin.id !== 'native'),
    [],
  );
  const [cloudBusy, setCloudBusy] = useState(false);
  const cloudBusyRef = useRef(false);
  const [progressMessage, setProgressMessage] = useState<string | undefined>();
  const [sheetState, setSheetState] = useState<{
    visible: boolean;
    selection: PendingRestoreSelection | undefined;
  }>(() => {
    const sources = e2eRestoreSelectionSources();
    return {
      visible: Boolean(sources),
      selection: sources ? pendingSelection(sources) : undefined,
    };
  });
  const afterSelectionDismiss = useAfterDismiss();
  const selection = sheetState.selection;
  const fileBusy = progressMessage !== undefined || isCompleting || sheetState.visible;
  const preparing = fileBusy || cloudBusy;
  const cloudRestoreAvailable = showCloudRestore && isSupabaseConfigured();

  const handleCloudBusyChange = useCallback(
    (busy: boolean) => {
      cloudBusyRef.current = busy;
      setCloudBusy(busy);
      onBusyChange?.(busy);
    },
    [onBusyChange],
  );

  const presentSelection = useCallback(
    (sources: readonly RestoreSourceOutput[]) => {
      afterSelectionDismiss.cancel();
      setSheetState({ visible: true, selection: pendingSelection(sources) });
    },
    [afterSelectionDismiss],
  );

  const onSelect = useCallback(
    async (pluginId: string) => {
      if (cloudBusyRef.current) return;
      setProgressMessage('Preparing restore source...');
      try {
        const result = await pickAndPrepareRestore(pluginId, (message, progress) => {
          setProgressMessage(
            progress === undefined ? message : `${message} ${Math.round(progress * 100)}%`,
          );
        });
        if (result === 'cancelled') return;
        presentSelection(result);
      } catch (error) {
        toast.error(
          error instanceof Error ? error.message : 'Could not prepare the selected backup.',
        );
      } finally {
        setProgressMessage(undefined);
      }
    },
    [presentSelection],
  );

  useEffect(() => {
    const prepare = e2ePrepareRestoreSelection();
    if (!prepare) return;
    let cancelled = false;
    void prepare
      .then(sources => {
        if (!cancelled) presentSelection(sources);
      })
      .catch(error => {
        if (cancelled) return;
        toast.error(
          error instanceof Error ? error.message : 'Could not prepare the selected backup.',
        );
      })
      .finally(() => {
        if (!cancelled) setProgressMessage(undefined);
      });
    return () => {
      cancelled = true;
    };
  }, [presentSelection]);

  return (
    <Box flex={1} testID="restore-source-slice">
      <ScrollView
        keyboardShouldPersistTaps="handled"
        style={styles.scrollView}
        contentContainerStyle={styles.scrollContent}
      >
        <Stack gap="xl" paddingTop="xl">
          {cloudRestoreAvailable && (
            <SetupCloudRestoreSection
              candidateName={candidateName}
              onCreateWorkplace={onCreateWorkplace}
              onBusyChange={handleCloudBusyChange}
              disabled={fileBusy}
            />
          )}
          <Stack gap="md">
            <CenteredHeading
              variant={cloudRestoreAvailable ? 'standard' : 'xl'}
              title={
                cloudRestoreAvailable
                  ? CLOUD_ACCOUNT_STRINGS.setupLocalBackupHeading
                  : ONBOARDING_STRINGS.restoreBackup
              }
              subtitle={AppConfig.strings.settings.importIntro}
            />
            <AppButton
              variant={cloudRestoreAvailable ? 'secondary' : 'primary'}
              size="lg"
              testID="restore-plugin-native"
              disabled={preparing}
              onPress={() => void onSelect('native')}
            >
              {ONBOARDING_STRINGS.chooseBackupFile}
            </AppButton>
            <AppText
              variant="caption"
              color="secondary"
              align="center"
              accessibilityLiveRegion="polite"
            >
              {progressMessage ?? AppConfig.strings.settings.importNote}
            </AppText>
          </Stack>
          {otherFormats.length > 0 && (
            <Stack gap="sm">
              <AppText variant="subheading" accessibilityRole="header">
                {ONBOARDING_STRINGS.otherFormats}
              </AppText>
              <ListGroup>
                {otherFormats.map(plugin => (
                  <ListRow
                    key={plugin.id}
                    title={plugin.name}
                    subtitle={plugin.description}
                    disabled={preparing}
                    onPress={() => void onSelect(plugin.id)}
                    testID={`restore-plugin-${plugin.id}`}
                  />
                ))}
              </ListGroup>
            </Stack>
          )}
        </Stack>
      </ScrollView>
      {selection && (
        <RestoreWorkplaceSelectionSheet
          visible={sheetState.visible}
          workplaces={selection.workplaces}
          selectedIndexes={selection.selectedIndexes}
          onChange={selectedIndexes =>
            setSheetState(current =>
              current.selection
                ? { ...current, selection: { ...current.selection, selectedIndexes } }
                : current,
            )
          }
          onClose={() => {
            afterSelectionDismiss.run(() => forgetAllPreparedRestores());
            setSheetState(current => ({ ...current, visible: false }));
          }}
          onDismiss={() => {
            afterSelectionDismiss.onDismiss();
            setSheetState(current =>
              current.visible ? current : { visible: false, selection: undefined },
            );
          }}
          onConfirm={() => {
            const sources = selectPreparedRestoreSources(
              selection.sources,
              selection.selectedIndexes,
            );
            if (!sources) {
              afterSelectionDismiss.run(() => forgetAllPreparedRestores());
              setSheetState(current => ({ ...current, visible: false }));
              return;
            }
            keepPreparedRestores(sources);
            afterSelectionDismiss.run(() => onContinue(sources));
            setSheetState(current => ({ ...current, visible: false }));
          }}
        />
      )}
    </Box>
  );
}

const styles = StyleSheet.create({
  scrollView: { flex: 1 },
  scrollContent: { paddingBottom: Spacing.xl },
});
