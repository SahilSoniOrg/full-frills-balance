import { conflictFixture, journalPayload } from '@/src/testing/syncFixtures';
import { SYNC_CONFLICTS_STRINGS } from '@/src/constants/copy/domains/syncConflictsStrings';
import { SyncConflictsView } from '@/src/features/settings/components/SyncConflictsView';
import { useSyncConflictsViewModel } from '@/src/features/settings/hooks/useSyncConflictsViewModel';
import { confirm } from '@/src/services/feedback/alerts';
import { workplaceConflictResolutionService, type SyncConflictRecord } from '@/src/services/sync';
import { formatRecordKey, parseSyncActionId } from '@/src/domain/sync/keys';
import type { SyncRecordWrite } from '@/src/domain/sync/actions';
import { useWorkplace } from '@/src/contexts/WorkplaceContext';
import { asWorkplaceId, type WorkplaceId } from '@/src/types/ids';
import { act, render, renderHook, waitFor } from '@testing-library/react-native';
import React from 'react';
import { BehaviorSubject, map, of, Subject } from 'rxjs';

let mockHealth = 'synced';
jest.mock('@/src/hooks/useSyncStatus', () => ({
  useWorkplaceSyncStatus: () => ({ health: mockHealth }),
}));

const WP_A = asWorkplaceId('11111111-1111-4111-8111-111111111111');
const WP_B = asWorkplaceId('22222222-2222-4222-8222-222222222222');
const ACT_1 = parseSyncActionId('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
const ACT_2 = parseSyncActionId('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');

let mockActiveWorkplace: { id: WorkplaceId; name: string } = { id: WP_A, name: 'Personal' };

jest.mock('@/src/contexts/WorkplaceContext', () => ({
  useWorkplace: () => ({
    workplaceId: mockActiveWorkplace.id,
    activeWorkplace: mockActiveWorkplace,
  }),
}));

jest.mock('@/src/features/settings/components/SyncConflictsView', () => {
  const React = jest.requireActual('react');
  const { Text } = jest.requireActual('react-native');
  return {
    SyncConflictsView: ({
      vm,
    }: {
      vm: {
        workplaceName: string;
        loading: boolean;
        openConflictCount: number;
        conflicts: { conflictId: string }[];
        failedActions: unknown[];
      };
    }) =>
      React.createElement(
        Text,
        { testID: 'conflicts-state' },
        JSON.stringify({
          name: vm.workplaceName,
          loading: vm.loading,
          count: vm.openConflictCount,
          ids: vm.conflicts.map(item => item.conflictId),
          failed: vm.failedActions.length,
        }),
      ),
  };
});

function WorkplaceSyncConflicts() {
  const vm = useSyncConflictsViewModel();
  return React.createElement(SyncConflictsView, { vm });
}

function SyncConflictsScreen() {
  const { workplaceId } = useWorkplace();
  return React.createElement(WorkplaceSyncConflicts, { key: workplaceId });
}

jest.mock('@/src/navigation/AppNavigation', () => ({
  AppNavigation: { toCloudAccount: jest.fn() },
}));

jest.mock('@/src/services/feedback/alerts', () => ({
  confirm: { show: jest.fn() },
}));

jest.mock('@/src/services/sync', () => ({
  ...jest.requireActual('@/src/domain/sync/wire'),
  summarizeWorkplaceOutbox: jest.fn(() => ({
    pendingEditCount: 0,
    failedValidationCount: 0,
    blockedByConflictCount: 0,
  })),
  workplaceSyncWorker: { syncNow: jest.fn() },
  workplaceConflictResolutionService: {
    observeIsWorkplaceSynced: jest.fn(),
    observeOpenConflicts: jest.fn(),
    observeFailedValidationActions: jest.fn(),
    observeUnappliedActions: jest.fn(),
    keepCloud: jest.fn(),
    keepMine: jest.fn(),
    discardMyConflicts: jest.fn(),
  },
}));

function makeRecord(overrides: Partial<SyncConflictRecord> = {}): SyncConflictRecord {
  return conflictFixture({
    workplaceId: WP_A,
    conflictId: 'cnf-1',
    actionId: ACT_1,
    entityId: 'jrn-1',
    recordKey: formatRecordKey('journal', 'jrn-1'),
    ...overrides,
  });
}

describe('useSyncConflictsViewModel', () => {
  let syncedSubject: BehaviorSubject<boolean>;
  let conflictsSubject: BehaviorSubject<SyncConflictRecord[]>;

  beforeEach(() => {
    jest.clearAllMocks();
    mockActiveWorkplace = { id: WP_A, name: 'Personal' };
    syncedSubject = new BehaviorSubject<boolean>(true);
    conflictsSubject = new BehaviorSubject<SyncConflictRecord[]>([makeRecord()]);

    jest
      .mocked(workplaceConflictResolutionService.observeIsWorkplaceSynced)
      .mockReturnValue(syncedSubject.asObservable());
    jest
      .mocked(workplaceConflictResolutionService.observeOpenConflicts)
      .mockReturnValue(conflictsSubject.asObservable());
    jest
      .mocked(workplaceConflictResolutionService.observeFailedValidationActions)
      .mockReturnValue(of([]));
    jest.mocked(workplaceConflictResolutionService.observeUnappliedActions).mockReturnValue(
      conflictsSubject.pipe(
        map(rows =>
          rows.map((row, index) => ({
            workplaceId: row.workplaceId,
            actionId: row.actionId,
            sequenceNum: index + 1,
            status: 'conflicted' as const,
            writes: [
              {
                recordKey: row.recordKey,
                baseRevision: row.proposedBaseRevision,
                deleted: row.proposed?.deleted ?? false,
                payload: row.proposed?.payload ?? null,
              } as SyncRecordWrite,
            ],
            attemptCount: 1,
            nextRetryAt: null,
            lastErrorCode: null,
            lastErrorMessage: null,
            serverSeq: null,
            createdAt: 1,
            updatedAt: 1,
          })),
        ),
      ),
    );
  });

  it('waits for successful sync before declaring a returning Space complete', async () => {
    mockHealth = 'syncing';
    conflictsSubject.next([makeRecord({ conflictReason: 'returning_device' })]);
    const { result, rerender } = renderHook(() => useSyncConflictsViewModel());
    expect(result.current.recoveryState).toBe('review');
    act(() => conflictsSubject.next([]));
    expect(result.current.recoveryState).toBe('pending');
    mockHealth = 'error';
    rerender(undefined);
    expect(result.current.recoveryState).toBe('pending');
    mockHealth = 'paused';
    rerender(undefined);
    expect(result.current.recoveryState).toBe('paused');
    mockHealth = 'synced';
    rerender(undefined);
    expect(result.current.recoveryState).toBe('complete');
  });

  it('does not claim the workplace is unsynced while the first load is in flight', async () => {
    const delayedSynced = new Subject<boolean>();
    const delayedConflicts = new Subject<SyncConflictRecord[]>();
    jest
      .mocked(workplaceConflictResolutionService.observeIsWorkplaceSynced)
      .mockReturnValue(delayedSynced.asObservable());
    jest
      .mocked(workplaceConflictResolutionService.observeOpenConflicts)
      .mockReturnValue(delayedConflicts.asObservable());

    const { result } = renderHook(() => useSyncConflictsViewModel());
    expect(result.current.loading).toBe(true);
    expect(result.current.isWorkplaceSynced).toBe(false);

    act(() => {
      delayedSynced.next(true);
    });
    expect(result.current.loading).toBe(true);
    expect(result.current.isWorkplaceSynced).toBe(false);

    act(() => {
      delayedConflicts.next([]);
    });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.isWorkplaceSynced).toBe(true);
  });

  it('scopes conflicts to the active synced workplace and resets on switch', async () => {
    conflictsSubject.next([
      makeRecord({ conflictId: 'cnf-real' }),
      makeRecord({
        conflictId: 'cnf-open-item',
        entityType: 'open_item',
        entityId: 'item-1',
        recordKey: formatRecordKey('open_item', 'item-1'),
      }),
    ]);

    const screen = render(React.createElement(SyncConflictsScreen));
    const state = () => JSON.parse(screen.getByTestId('conflicts-state').props.children);

    await waitFor(() => expect(state().loading).toBe(false));
    expect(state()).toEqual({
      name: 'Personal',
      loading: false,
      count: 2,
      ids: ['cnf-real', 'cnf-open-item'],
      failed: 0,
    });

    const businessConflicts = new Subject<SyncConflictRecord[]>();
    jest
      .mocked(workplaceConflictResolutionService.observeOpenConflicts)
      .mockReturnValue(businessConflicts.asObservable());
    mockActiveWorkplace = { id: WP_B, name: 'Business' };
    screen.rerender(React.createElement(SyncConflictsScreen));
    expect(state()).toEqual({ name: 'Business', loading: true, count: 0, ids: [], failed: 0 });
    act(() => businessConflicts.next([]));

    await waitFor(() =>
      expect(state()).toEqual({ name: 'Business', loading: false, count: 0, ids: [], failed: 0 }),
    );
    expect(workplaceConflictResolutionService.observeOpenConflicts).toHaveBeenCalledWith(WP_B);
  });

  it('wires Keep cloud and shows an info notice when no actions are invalidated', async () => {
    jest.mocked(workplaceConflictResolutionService.keepCloud).mockImplementation(async () => {
      conflictsSubject.next([]);
      return {
        conflict: makeRecord({ status: 'resolved_cloud' }),
        alreadyResolved: false,
        removedActionIds: [ACT_1],
      };
    });

    const { result } = renderHook(() => useSyncConflictsViewModel());
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      result.current.onKeepCloud('cnf-1');
    });

    await waitFor(() => expect(result.current.busyConflictId).toBeNull());
    expect(workplaceConflictResolutionService.keepCloud).toHaveBeenCalledWith(
      WP_A,
      'cnf-1',
      expect.any(String),
    );
    expect(result.current.notice?.tone).toBe('info');
  });

  it('handles Keep mine queued and re-conflicted outcomes via live observation', async () => {
    const newerRecord = makeRecord({
      conflictId: 'cnf-newer',
      actionId: ACT_2,
      acceptedRevision: 5,
      acceptedPayloadJson: JSON.stringify(journalPayload('Even newer cloud edit', 'jrn-1', WP_A)),
    });

    jest.mocked(workplaceConflictResolutionService.keepMine).mockResolvedValueOnce({
      outcome: 'queued',
      conflict: makeRecord({ status: 'resolved_mine' }),
      alreadyResolved: false,
      oldActionId: ACT_1,
      newActionId: ACT_2,
      rebasedBaseRevisions: {},
      newerConflict: null,
      syncResult: null,
    });

    const { result } = renderHook(() => useSyncConflictsViewModel());
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      result.current.onKeepMine('cnf-1');
    });

    await waitFor(() => expect(result.current.busyConflictId).toBeNull());
    expect(workplaceConflictResolutionService.keepMine).toHaveBeenCalledWith(WP_A, 'cnf-1', {
      syncImmediately: true,
      reviewedScope: expect.any(String),
    });
    expect(result.current.notice?.message).toBe(SYNC_CONFLICTS_STRINGS.keepMineQueued);

    jest.mocked(workplaceConflictResolutionService.keepMine).mockImplementationOnce(async () => {
      conflictsSubject.next([newerRecord]);
      return {
        outcome: 'reconflicted',
        conflict: makeRecord({ status: 'resolved_mine' }),
        alreadyResolved: false,
        oldActionId: ACT_1,
        newActionId: ACT_2,
        rebasedBaseRevisions: {},
        newerConflict: newerRecord,
        syncResult: null,
      };
    });

    await act(async () => {
      result.current.onKeepMine('cnf-1');
    });

    await waitFor(() => expect(result.current.busyConflictId).toBeNull());
    expect(result.current.notice?.message).toBe(SYNC_CONFLICTS_STRINGS.keepMineReconflicted);
    await waitFor(() => expect(result.current.conflicts[0]?.conflictId).toBe('cnf-newer'));
  });

  it('confirms before discarding all conflicts, refreshes, and surfaces info notices', async () => {
    conflictsSubject.next([makeRecord(), makeRecord({ conflictId: 'cnf-2', actionId: ACT_2 })]);
    jest
      .mocked(workplaceConflictResolutionService.discardMyConflicts)
      .mockImplementationOnce(async () => {
        conflictsSubject.next([]);
        return {
          discardedConflictIds: ['cnf-1', 'cnf-2'],
          removedActionIds: [ACT_1, ACT_2],
        };
      })
      .mockImplementationOnce(async () => {
        conflictsSubject.next([]);
        return {
          discardedConflictIds: ['cnf-1'],
          removedActionIds: [ACT_1],
        };
      });

    const { result } = renderHook(() => useSyncConflictsViewModel());
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => {
      result.current.onDiscardMyConflicts();
    });

    expect(confirm.show).toHaveBeenCalledWith(
      expect.objectContaining({
        title: SYNC_CONFLICTS_STRINGS.discardMyConflictsConfirmTitle,
        message: SYNC_CONFLICTS_STRINGS.discardMyConflictsConfirmMessage(2),
        confirmText: SYNC_CONFLICTS_STRINGS.discardMyConflicts,
        destructive: true,
        onConfirm: expect.any(Function),
      }),
    );
    expect(workplaceConflictResolutionService.discardMyConflicts).not.toHaveBeenCalled();

    const firstConfirm = jest.mocked(confirm.show).mock.calls[0]?.[0];
    await act(async () => {
      firstConfirm?.onConfirm();
    });

    await waitFor(() => expect(result.current.busyAction).toBeNull());
    expect(workplaceConflictResolutionService.discardMyConflicts).toHaveBeenCalledWith(
      WP_A,
      expect.any(String),
    );
    expect(result.current.notice).toEqual({
      tone: 'info',
      message: SYNC_CONFLICTS_STRINGS.discardMyConflictsSuccess(2),
    });
    await waitFor(() => expect(result.current.conflicts).toEqual([]));

    act(() => {
      conflictsSubject.next([makeRecord()]);
    });
    await waitFor(() => expect(result.current.conflicts).toHaveLength(1));

    act(() => {
      result.current.onDiscardMyConflicts();
    });
    const secondConfirm = jest.mocked(confirm.show).mock.calls[1]?.[0];
    await act(async () => {
      secondConfirm?.onConfirm();
    });

    await waitFor(() => expect(result.current.busyAction).toBeNull());
    expect(result.current.notice).toEqual({
      tone: 'info',
      message: SYNC_CONFLICTS_STRINGS.discardMyConflictsSuccess(1),
    });
  });

  it('surfaces errors and clears busyAction if discardMyConflicts rejects', async () => {
    jest
      .mocked(workplaceConflictResolutionService.discardMyConflicts)
      .mockRejectedValueOnce(new Error('Discard failed'));

    const { result } = renderHook(() => useSyncConflictsViewModel());
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => {
      result.current.onDiscardMyConflicts();
    });

    const onConfirm = jest.mocked(confirm.show).mock.calls[0]?.[0]?.onConfirm;
    await act(async () => {
      onConfirm?.();
    });

    await waitFor(() => expect(result.current.busyAction).toBeNull());
    expect(result.current.error).toBe('Discard failed');
    expect(result.current.notice).toBeNull();
  });
});
