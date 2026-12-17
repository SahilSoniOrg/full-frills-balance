import { useWorkplace } from '@/src/contexts/WorkplaceContext';
import { useObservable } from '@/src/hooks/useObservable';
import { useShareable } from '@/src/hooks/useShareable';
import { useGlobalSyncStatus } from '@/src/hooks/useSyncStatus';
import { analytics } from '@/src/services/analytics';
import { createBackupShareable } from '@/src/services/sharing/backupShareable';
import { workplaceService } from '@/src/services/WorkplaceService';
import type { WorkplaceId } from '@/src/types/ids';
import { ShareFormat } from '@/src/types/sharing';
import type { ShareOutcome } from '@/src/types/sharing';
import type { BackupScope } from '@/src/services/export';
import { useCallback, useMemo, useState } from 'react';

function formatBackupTimestamp(date = new Date()) {
  return date.toISOString().replace(/[:.]/g, '-').slice(0, 19);
}

interface DataExportViewModel {
  workplaces: ReturnType<typeof useSortedWorkplaces>;
  activeWorkplaceId: WorkplaceId;
  backupScope: BackupScope;
  selectedWorkplaceIds: string[];
  setBackupScope: (scope: BackupScope) => void;
  setSelectedWorkplaceIds: (ids: string[]) => void;
  canConfirmExport: boolean;
  isScopePickerVisible: boolean;
  setIsScopePickerVisible: (value: boolean) => void;
  isExporting: boolean;
  isPreparingExport: boolean;
  isNamingExport: boolean;
  setIsNamingExport: (value: boolean) => void;
  exportFilename: string;
  setExportFilename: (value: string) => void;
  onExport: () => void;
  onConfirmExport: () => void;
  exportProgress: number;
  exportProgressMessage: string;
}

function useSortedWorkplaces() {
  const { data: workplaces = [] } = useObservable(
    () => workplaceService.observeAllWorkplaces(),
    [],
    [],
  );
  return [...workplaces].sort((a, b) => a.name.localeCompare(b.name));
}

export function useDataExportViewModel(signOutBackup = false): DataExportViewModel {
  const { workplaceId } = useWorkplace();
  const workplaces = useSortedWorkplaces();
  const syncStatus = useGlobalSyncStatus();
  const [isNamingExport, setIsNamingExport] = useState(false);
  const [exportFilename, setExportFilename] = useState('');
  const [defaultTimestamp, setDefaultTimestamp] = useState(() => formatBackupTimestamp());
  const [backupScope, setBackupScope] = useState<BackupScope>(signOutBackup ? 'all' : 'active');
  const [selection, setSelectedWorkplaceIds] = useState<string[] | null>(
    signOutBackup ? null : [workplaceId],
  );
  const selectedWorkplaceIds =
    selection ??
    workplaces
      .filter(workplace => syncStatus.byWorkplace.get(workplace.id)?.isSynced)
      .map(workplace => workplace.id);
  const [isScopePickerVisible, setIsScopePickerVisible] = useState(false);

  const workplaceIds = useMemo<WorkplaceId[]>(() => {
    if (backupScope === 'all') return workplaces.map(workplace => workplace.id);
    if (backupScope === 'active') return [workplaceId];
    return workplaces
      .filter(workplace => selectedWorkplaceIds.includes(workplace.id))
      .map(workplace => workplace.id);
  }, [backupScope, selectedWorkplaceIds, workplaceId, workplaces]);
  const canConfirmExport = workplaceIds.length > 0;
  const sanitizedName = exportFilename
    .trim()
    .replace(/[^a-z0-9-_]/gi, '-')
    .substring(0, 50);
  const source = useMemo(() => {
    return createBackupShareable({
      id: 'data-export',
      title: 'Data Backup',
      filename: sanitizedName || `balance-export-${defaultTimestamp}`,
      workplaceIds,
      exportScope: backupScope === 'all' ? 'all' : 'selected',
    });
  }, [backupScope, defaultTimestamp, sanitizedName, workplaceIds]);
  const shareable = useShareable(source, { errorMessage: 'Could not export data' });

  const onExport = useCallback(() => {
    setDefaultTimestamp(formatBackupTimestamp());
    setIsNamingExport(true);
  }, []);

  const onConfirmExport = useCallback(async () => {
    if (!canConfirmExport) return;
    analytics.trackFeatureUsage('data_management', 'export_initiated');
    // Dismiss before delivery. Android follow-ups (folder picker, Just Save /
    // Share) use system sheets or non-native ConfirmDialog overlays that cannot
    // appear above this naming Modal. SharingRuntime no longer aborts preparation
    // on the brief inactive flicker from Modal dismiss.
    setIsNamingExport(false);
    const outcome: ShareOutcome = await shareable.save(ShareFormat.ZIP);
    if (outcome.kind === 'saved' || outcome.kind === 'handed-off') {
      analytics.trackFeatureUsage('data_management', 'export_completed', {
        has_custom_filename: !!sanitizedName,
        filename_length: sanitizedName.length,
      });
    }
  }, [canConfirmExport, sanitizedName, shareable]);

  const progress = shareable.progress;
  return {
    workplaces,
    activeWorkplaceId: workplaceId,
    backupScope,
    selectedWorkplaceIds,
    setBackupScope,
    setSelectedWorkplaceIds,
    canConfirmExport,
    isScopePickerVisible,
    setIsScopePickerVisible,
    isExporting: shareable.isPending,
    isPreparingExport: shareable.isPreparing,
    isNamingExport,
    setIsNamingExport,
    exportFilename,
    setExportFilename,
    onExport,
    onConfirmExport,
    exportProgress: progress?.progress ?? 0,
    exportProgressMessage: progress?.message ?? '',
  };
}
