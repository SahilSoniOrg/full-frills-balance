import { AppNavigation } from '@/src/navigation/AppNavigation';
import { confirm, toast } from '@/src/services/feedback/alerts';
import { AppButton, AppText, LoadingView } from '@/src/components/core';
import { Spacing } from '@/src/constants/design-tokens';
import { ONBOARDING_STRINGS as copy } from '@/src/constants/copy/domains/onboardingStrings';
import { Box, Page, Stack } from '@/src/design-system';
import { PostedJournalImportError } from '@/src/domain/accounting/PostedJournalImportError';
import {
  readSetupDraftSnapshot,
  subscribeToSetupDraft,
} from '@/src/services/setup/launchProjection';
import { preferences } from '@/src/services/preferences';
import { Redirect, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ScrollView } from 'react-native-gesture-handler';
import { withPrivacyScope } from '@/src/contexts/PrivacyScope';
import { useCreationLaunch } from '@/src/contexts/CreationLaunchContext';
import { DeviceSetupSlice } from './DeviceSetupSlice';
import { RestoreSourceSlice } from './RestoreSourceSlice';
import { RestoreSummarySlice } from './RestoreSummarySlice';
import { startFirstRunRestoreFromDeviceName } from './SetupCoordinator';
import type { SetupSliceOutputById } from './SetupCoordinator';
import {
  discardUnreadableSetupDraft,
  clearSetupDraft,
  loadSetupDraft,
  saveSetupDraft,
} from './SetupDraftStore';
import { getSetupRecipe } from './setupRecipes';
import { requestedRestoreJourney, setupJourneyConflicts } from './setupRouting';

import { RestoreJournalRecovery } from './RestoreJournalRecovery';
import {
  applyPreparedRestoreFxSuggestions,
  editPreparedRestoreJournal,
  getPreparedRestoreWorkplaceName,
  getPreparedRestoreJournalIssues,
  ignorePreparedRestoreJournal,
  type PreparedRestoreJournalIssueView,
  type RestoreJournalLineEdit,
} from './pickRestoreSource';
import {
  abandonRestoreJourney,
  applySetupOutcome,
  createJourneyCoordinator,
  resolveSetupJourney,
  restoreLeaveNeedsConfirm,
  shouldExitCompletedFirstRunRestore,
} from './setupRuntime';
import {
  restoreSources,
  type RestoreJourneyId,
  type RestoreSetupDraft,
  type RestoreSummaryIntent,
  type SetupDraft,
  type SetupSliceId,
} from './setupTypes';
import { WorkplaceSetupSlice } from './WorkplaceSetupSlice';
import { WorkplaceSetupLayout } from '@/src/features/setup/components/workplace-setup/WorkplaceSetupLayout';
import { useSetupJourneyViewState } from './hooks/useSetupJourneyViewState';

function restoreChangesSummary(changeCount: number, workplaceCount: number): string {
  const changes = `${changeCount} ${changeCount === 1 ? 'change' : 'changes'}`;
  const scope =
    workplaceCount > 1 ? `while restoring ${workplaceCount} workplaces` : 'during restore';
  return `We applied ${changes} ${scope}. Review the list, then continue.`;
}

function SetupJourneyScreen({
  journeyId,
  candidateName,
  onSwitchJourney,
}: {
  journeyId: RestoreJourneyId;
  readonly candidateName: string;
  onSwitchJourney: (journeyId: RestoreJourneyId, name?: string) => void;
}) {
  const { returnToWorkplacePicker } = useCreationLaunch();
  const recipe = getSetupRecipe(journeyId);
  const coordinator = useMemo(() => createJourneyCoordinator(journeyId), [journeyId]);

  useSyncExternalStore(subscribeToSetupDraft, readSetupDraftSnapshot, readSetupDraftSnapshot);
  const [submittingSlice, setSubmittingSlice] = useState<SetupSliceId>();
  const [cloudRestoreBusy, setCloudRestoreBusy] = useState(false);
  const [resolutionError, setResolutionError] = useState<string>();
  const [restoreJournalFailure, setRestoreJournalFailure] = useState<{
    error: PostedJournalImportError;
    entries?: readonly PreparedRestoreJournalIssueView[];
    refreshing: boolean;
  }>();
  const [restoreFxRepairReport, setRestoreFxRepairReport] = useState<readonly string[]>([]);
  const restoreFxRepairReportRef = useRef<readonly string[]>([]);
  const [showRestoreFxRepairCompletion, setShowRestoreFxRepairCompletion] = useState(false);
  const [restorePublicationProgress, setRestorePublicationProgress] = useState<string>();
  const draft = coordinator.getDraft();
  const action = coordinator.next();
  const slice =
    action.kind === 'present'
      ? action.sliceId
      : recipe.entries.find(entry => entry.kind === 'slice')?.sliceId;
  const resolving = action.kind === 'auto_accept' || action.kind === 'run_effect';
  const bulkRestoreCount = restoreSources(draft).length;

  const showResolutionFailure = (error: unknown) => {
    const message = error instanceof Error ? error.message : 'Could not continue Setup.';
    setResolutionError(message);
    if (!(error instanceof PostedJournalImportError)) {
      setRestoreJournalFailure(undefined);
      return;
    }

    setRestoreJournalFailure({
      error,
      entries: restoreJournalFailure?.entries,
      refreshing: true,
    });
    void getPreparedRestoreJournalIssues(draft, error.workplaceId, error.issues)
      .then(entries => {
        setRestoreJournalFailure(current =>
          current?.error === error ? { error, entries, refreshing: false } : current,
        );
      })
      .catch(() => {
        setRestoreJournalFailure(current => (current?.error === error ? undefined : current));
      });
  };

  const resolutionToastMessage = (error: unknown, fallback: string) =>
    error instanceof PostedJournalImportError
      ? error.details || 'A journal entry needs attention.'
      : error instanceof Error
        ? error.message
        : fallback;

  const settle = async () => {
    const nextAction = await coordinator.runPendingEffect(message =>
      setRestorePublicationProgress(message),
    );
    if (nextAction.kind === 'present') {
      coordinator.present(nextAction.sliceId);
      return;
    }
    if (nextAction.kind === 'finish') {
      if (restoreFxRepairReportRef.current.length > 0) {
        setShowRestoreFxRepairCompletion(true);
        return;
      }
      applySetupOutcome(await coordinator.finish(), recipe, undefined, returnToWorkplacePicker);
    }
  };

  const recordRestoreChanges = (changes: readonly string[]) => {
    const updated = [...restoreFxRepairReportRef.current, ...changes];
    restoreFxRepairReportRef.current = updated;
    setRestoreFxRepairReport(updated);
  };

  useEffect(() => {
    const persisted = loadSetupDraft();
    if (!persisted || persisted.journeyId !== journeyId) {
      saveSetupDraft(coordinator.getDraft());
    }
    void settle().catch(error => {
      showResolutionFailure(error);
      toast.error(resolutionToastMessage(error, 'Could not resume Setup.'));
    });
    // Resume publication or auto-accept once when this journey mounts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coordinator]);

  const advance = async <K extends SetupSliceId>(
    sliceId: K,
    output: SetupSliceOutputById[K],
  ): Promise<void> => {
    setSubmittingSlice(sliceId);
    setResolutionError(undefined);
    try {
      await coordinator.accept(sliceId, output);
      await settle();
    } catch (error) {
      showResolutionFailure(error);
      toast.error(resolutionToastMessage(error, 'Could not continue Setup.'));
    } finally {
      setSubmittingSlice(undefined);
    }
  };

  const discardRestore = async () => {
    setSubmittingSlice('restore_summary');
    try {
      await abandonRestoreJourney(coordinator.getDraft(), recipe);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not discard restore.');
    } finally {
      setSubmittingSlice(undefined);
    }
  };

  const confirmAbandonRestore = () => {
    confirm.show({
      title: 'Discard restore?',
      message: restoreLeaveNeedsConfirm(coordinator.getDraft())
        ? 'This deletes the restored workplace from this device and cannot be undone.'
        : 'This discards the prepared backup. Nothing has been saved to this device yet.',
      confirmText: 'Discard',
      destructive: true,
      onConfirm: () => {
        void discardRestore();
      },
    });
  };

  const acceptRestoreIntent = async (intent: RestoreSummaryIntent) => {
    if (intent === 'discard') {
      if (restoreLeaveNeedsConfirm(coordinator.getDraft())) confirmAbandonRestore();
      else await discardRestore();
      return;
    }
    setSubmittingSlice('restore_summary');
    try {
      await coordinator.accept('restore_summary', { intent });
      await settle();
    } catch (error) {
      showResolutionFailure(error);
      toast.error(resolutionToastMessage(error, 'Could not continue restore.'));
    } finally {
      setSubmittingSlice(undefined);
    }
  };

  const retryRestore = async () => {
    setSubmittingSlice('restore_source');
    setResolutionError(undefined);
    setRestoreJournalFailure(undefined);
    try {
      await settle();
    } catch (error) {
      showResolutionFailure(error);
    } finally {
      setSubmittingSlice(undefined);
    }
  };

  const runRestoreJournalMutation = async (
    mutate: (
      restoreDraft: RestoreSetupDraft,
      failure: NonNullable<typeof restoreJournalFailure>,
    ) => Promise<readonly string[]>,
  ) => {
    if (!restoreJournalFailure) return;
    const restoreDraft = draft;
    const failure = restoreJournalFailure;
    setSubmittingSlice('restore_source');
    setResolutionError(undefined);
    try {
      const changes = await mutate(restoreDraft, failure);
      const workplaceName = getPreparedRestoreWorkplaceName(
        restoreDraft,
        failure.error.workplaceId,
      );
      recordRestoreChanges(
        workplaceName ? changes.map(change => `${workplaceName} · ${change}`) : changes,
      );
      await settle();
    } catch (error) {
      showResolutionFailure(error);
    } finally {
      setSubmittingSlice(undefined);
    }
  };

  const applyRestoreJournalEdit = (journalId: string, edits: readonly RestoreJournalLineEdit[]) =>
    runRestoreJournalMutation(async (restoreDraft, failure) => [
      await editPreparedRestoreJournal(restoreDraft, failure.error.workplaceId, journalId, edits),
    ]);

  const ignoreRestoreJournal = (journalId: string) =>
    runRestoreJournalMutation(async (restoreDraft, failure) => [
      await ignorePreparedRestoreJournal(restoreDraft, failure.error.workplaceId, journalId),
    ]);

  const applyRestoreFxSuggestions = (journalIds: readonly string[]) =>
    runRestoreJournalMutation(async (restoreDraft, failure) => {
      const selectedIds = new Set(journalIds);
      const selectedIssues = failure.error.issues.filter(issue => selectedIds.has(issue.journalId));
      const result = await applyPreparedRestoreFxSuggestions(
        restoreDraft,
        failure.error.workplaceId,
        selectedIssues,
      );
      return result.changes;
    });

  const continueAfterRestoreChanges = async () => {
    setSubmittingSlice('restore_summary');
    try {
      applySetupOutcome(await coordinator.finish(), recipe, undefined, returnToWorkplacePicker);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not finish restore.');
    } finally {
      setSubmittingSlice(undefined);
    }
  };

  const { workplaceStep, setWorkplaceStep, displayName, workplaceInitial, displayProgress } =
    useSetupJourneyViewState({
      candidateName,
      recipe,
      draft,
      action,
      slice,
    });

  const goBack = () => {
    if (restoreLeaveNeedsConfirm(draft) && slice === 'restore_summary') {
      confirmAbandonRestore();
      return;
    }
    const result = coordinator.back();
    if (result.kind !== 'at_start') return;
    if (restoreLeaveNeedsConfirm(draft)) confirmAbandonRestore();
    else void discardRestore();
  };

  const renderSlice = () => {
    if (!slice || resolving) return null;
    switch (slice) {
      case 'device':
        return (
          <DeviceSetupSlice
            initialName={displayName}
            isCompleting={submittingSlice === 'device'}
            onContinue={output => void advance('device', output)}
            onRestore={name => {
              startFirstRunRestoreFromDeviceName(name);
              onSwitchJourney('first_run_restore');
            }}
            onPrivacyNotice={AppNavigation.toPrivacyNotice}
          />
        );
      case 'restore_source':
        return (
          <RestoreSourceSlice
            isCompleting={submittingSlice === 'restore_source'}
            showCloudRestore={journeyId !== 'settings_restore'}
            candidateName={draft.restore.deviceCandidate?.value}
            onBusyChange={setCloudRestoreBusy}
            onContinue={output => void advance('restore_source', output)}
            onStartFreshSpace={() => {
              const name = draft.restore.deviceCandidate?.value;
              clearSetupDraft();
              if (journeyId === 'first_run_restore') AppNavigation.toFirstRun(name);
              else
                AppNavigation.toAddWorkplace({
                  context:
                    journeyId === 'empty_device_restore'
                      ? 'registered_empty_device'
                      : journeyId === 'picker_restore'
                        ? 'workplace_picker'
                        : 'existing_workplace_entry',
                  origin: '/onboarding',
                  navigation: 'replace',
                });
            }}
          />
        );
      case 'workplace': {
        return (
          <WorkplaceSetupSlice
            initial={workplaceInitial}
            resumeStep={workplaceStep}
            identityMode={recipe.workplaceIdentity}
            isCompleting={submittingSlice === 'workplace'}
            onCheckpointChange={setWorkplaceStep}
            onContinue={output => {
              void advance('workplace', output);
            }}
            onBack={() => {
              goBack();
            }}
          />
        );
      }
      case 'restore_summary':
        return recipe.restoreSummary ? (
          <RestoreSummarySlice
            draft={draft}
            actions={recipe.restoreSummary}
            isCompleting={submittingSlice === 'restore_summary'}
            onIntent={intent => void acceptRestoreIntent(intent)}
          />
        ) : null;
      default:
        return null;
    }
  };

  return (
    <WorkplaceSetupLayout
      testID="setup-screen"
      currentStep={displayProgress.current}
      totalSteps={displayProgress.total}
      stepName={
        slice === 'workplace'
          ? workplaceStep === 'currency'
            ? copy.progressCurrency
            : copy.progressIdentity
          : slice === 'restore_source'
            ? copy.progressRestoreSource
            : slice === 'restore_summary'
              ? copy.progressReview
              : slice === 'device'
                ? copy.progressDevice
                : copy.progressSetup
      }
      keyboardAvoiding
      backAction={
        !resolving && (slice === 'restore_source' || slice === 'restore_summary')
          ? goBack
          : undefined
      }
      backDisabled={
        submittingSlice !== undefined || (slice === 'restore_source' && cloudRestoreBusy)
      }
    >
      {showRestoreFxRepairCompletion ? (
        <Box flex={1} padding="lg">
          <Stack flex={1} gap="md">
            <AppText variant="title">Restore changes applied</AppText>
            <AppText variant="body" color="secondary">
              {restoreChangesSummary(restoreFxRepairReport.length, bulkRestoreCount)}
            </AppText>
            <ScrollView
              style={{ flex: 1 }}
              contentContainerStyle={{ paddingBottom: Spacing.md }}
              showsVerticalScrollIndicator
              testID="restore-changes-scroll"
            >
              <Stack gap="sm">
                {restoreFxRepairReport.map((change, index) => (
                  <AppText
                    key={`${index}-${change}`}
                    testID={`restore-fx-repair-change-${index}`}
                    variant="caption"
                    color="secondary"
                  >
                    {change}
                  </AppText>
                ))}
              </Stack>
            </ScrollView>
            <AppButton
              variant="primary"
              onPress={() => void continueAfterRestoreChanges()}
              loading={submittingSlice === 'restore_summary'}
              disabled={submittingSlice !== undefined}
            >
              Continue to restored data
            </AppButton>
          </Stack>
        </Box>
      ) : resolving && restoreJournalFailure ? (
        <Box flex={1} padding="lg">
          <RestoreJournalRecovery
            details={restoreJournalFailure.error.details}
            issues={restoreJournalFailure.entries}
            previouslyAppliedChanges={restoreFxRepairReport}
            isBusy={submittingSlice !== undefined || restoreJournalFailure.refreshing}
            onRetry={() => void retryRestore()}
            onApplyFxSuggestions={journalIds => void applyRestoreFxSuggestions(journalIds)}
            onIgnore={journalId => void ignoreRestoreJournal(journalId)}
            onSaveEdits={(journalId, edits) => void applyRestoreJournalEdit(journalId, edits)}
          />
        </Box>
      ) : resolving && resolutionError ? (
        <Box flex={1} padding="lg" justifyContent="center">
          <Stack gap="md">
            <AppText variant="body" color="secondary">
              {resolutionError}
            </AppText>
            <AppButton variant="primary" onPress={() => void retryRestore()}>
              Retry
            </AppButton>
          </Stack>
        </Box>
      ) : resolving ? (
        <LoadingView
          loading
          text={
            restorePublicationProgress ??
            (bulkRestoreCount > 1 ? `Restoring workplaces (1/${bulkRestoreCount})...` : undefined)
          }
        />
      ) : (
        renderSlice()
      )}
    </WorkplaceSetupLayout>
  );
}

function resumeSavedSetup(existing: SetupDraft) {
  if (existing.kind === 'restore') {
    AppNavigation.toSetupJourney(existing.journeyId);
    return;
  }
  if (existing.intent === 'first_run') {
    AppNavigation.toFirstRun(existing.draft.displayName.trim() || undefined);
    return;
  }
  AppNavigation.toAddWorkplace({
    context:
      existing.context === 'unregistered_device' ? 'existing_workplace_entry' : existing.context,
    origin: 'setup_conflict',
    navigation: 'replace',
  });
}

function SetupDraftContention({
  existing,
  onResume,
}: {
  readonly existing: SetupDraft;
  readonly onResume: () => void;
}) {
  const publishedCreation = existing.kind === 'cash_clarity' && existing.publication !== undefined;
  return (
    <Page testID="setup-draft-contention">
      <Box flex={1} padding="lg" justifyContent="center">
        <Stack gap="md">
          <AppText variant="title">{copy.sessionConflictTitle}</AppText>
          <AppText variant="body" color="secondary">
            {copy.sessionConflictBody}
          </AppText>
          <AppButton testID="setup-draft-resume" variant="primary" onPress={onResume}>
            {publishedCreation ? copy.retryOpen : copy.resumeSetup}
          </AppButton>
          {publishedCreation ? null : (
            <AppButton
              testID="setup-draft-discard"
              variant="secondary"
              onPress={() => clearSetupDraft()}
            >
              {copy.discardAndContinue}
            </AppButton>
          )}
          <AppButton variant="ghost" onPress={() => AppNavigation.back()}>
            {copy.back}
          </AppButton>
        </Stack>
      </Box>
    </Page>
  );
}

function UnreadableSetupDraft() {
  return (
    <Page testID="setup-unreadable-draft">
      <Box flex={1} padding="lg" justifyContent="center">
        <Stack gap="md">
          <AppText variant="title">Setup could not be resumed</AppText>
          <AppText variant="body" color="secondary">
            The saved setup draft is invalid. Discard it to start again. Published restore books, if
            any, stay on this device until you delete them from Settings.
          </AppText>
          <AppButton variant="primary" onPress={() => discardUnreadableSetupDraft()}>
            Discard saved setup
          </AppButton>
        </Stack>
      </Box>
    </Page>
  );
}

function SetupScreen() {
  const { mode, journey } = useLocalSearchParams<{
    mode?: string;
    journey?: string;
  }>();
  const snapshot = useSyncExternalStore(
    subscribeToSetupDraft,
    readSetupDraftSnapshot,
    readSetupDraftSnapshot,
  );
  const [journeyOverride, setJourneyOverride] = useState<RestoreJourneyId>();
  const [candidateName, setCandidateName] = useState('');
  if (snapshot && !loadSetupDraft()) {
    return <UnreadableSetupDraft />;
  }
  // The completed draft can clear before navigation leaves this route. Do not
  // start a second first-run restore while the launch gate opens the books.
  if (
    shouldExitCompletedFirstRunRestore(journey, !!snapshot, preferences.device.deviceRegistered)
  ) {
    return <Redirect href="/(tabs)" />;
  }
  const persisted = loadSetupDraft();
  // Compare the journey this visit asked for. resolveSetupJourney would
  // substitute the saved restore and hide the conflict with itself.
  const requestedJourneyId = requestedRestoreJourney(journey, journeyOverride);
  if (setupJourneyConflicts(persisted, requestedJourneyId)) {
    return (
      <SetupDraftContention
        existing={persisted}
        onResume={() => {
          setJourneyOverride(undefined);
          resumeSavedSetup(persisted);
        }}
      />
    );
  }
  const journeyId = resolveSetupJourney({ mode, journey }, journeyOverride);
  if (!journeyId) {
    if (preferences.device.activeWorkplaceId) {
      return <Redirect href="/(tabs)" />;
    }
    return <Redirect href={{ pathname: '/onboarding', params: { journey: 'first_run' } }} />;
  }
  return (
    <SetupJourneyScreen
      key={journeyId}
      journeyId={journeyId}
      candidateName={candidateName}
      onSwitchJourney={(nextJourney, name) => {
        if (name !== undefined) setCandidateName(name);
        setJourneyOverride(nextJourney);
      }}
    />
  );
}

export default withPrivacyScope(SetupScreen);
