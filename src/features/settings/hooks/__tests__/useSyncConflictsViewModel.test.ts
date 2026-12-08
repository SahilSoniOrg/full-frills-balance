import { conflictFixture, journalPayload } from '@/src/testing/syncFixtures';
import { SYNC_CONFLICTS_STRINGS } from '@/src/constants/copy/domains/syncConflictsStrings';
import { SyncConflictsView } from '@/src/features/settings/components/SyncConflictsView';
import { useSyncConflictsViewModel } from '@/src/features/settings/hooks/useSyncConflictsViewModel';
import { confirm } from '@/src/services/feedback/alerts';
import { workplaceConflictResolutionService, type SyncConflictRecord } from '@/src/services/sync';
import { formatRecordKey, parseSyncActionId } from '@/src/domain/sync/keys';
import { useWorkplace } from '@/src/contexts/WorkplaceContext';
import { asWorkplaceId, type WorkplaceId } from '@/src/types/ids';
import { act, render, renderHook, waitFor } from '@testing-library/react-native';
import React from 'react';
import { BehaviorSubject, of, Subject } from 'rxjs';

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
  ...jest.requireActual('@/src/domain/sync/conflictTypes'),
  ...jest.requireActual('@/src/domain/sync/wire'),
  workplaceConflictResolutionService: {
    observeIsWorkplaceSynced: jest.fn(),
    listOpenConflicts: jest.fn(),
    observeFailedValidationActions: jest.fn(),
    keepCloud: jest.fn(),
    keepMine: jest.fn(),
    discardMyConflicts: jest.fn(),
    discardFailedValidationAction: jest.fn(),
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

  beforeEach(() => {
    jest.clearAllMocks();
    mockActiveWorkplace = { id: WP_A, name: 'Personal' };
    syncedSubject = new BehaviorSubject<boolean>(true);

    jest
      .mocked(workplaceConflictResolutionService.observeIsWorkplaceSynced)
      .mockReturnValue(syncedSubject.asObservable());
    jest
      .mocked(workplaceConflictResolutionService.listOpenConflicts)
      .mockResolvedValue([makeRecord()]);
    jest
      .mocked(workplaceConflictResolutionService.observeFailedValidationActions)
      .mockReturnValue(of([]));
  });

  it('does not claim the workplace is unsynced while the first load is in flight', async () => {
    const delayedSynced = new Subject<boolean>();
    jest
      .mocked(workplaceConflictResolutionService.observeIsWorkplaceSynced)
      .mockReturnValue(delayedSynced.asObservable());
    let resolveRows: (rows: SyncConflictRecord[]) => void = () => {};
    jest.mocked(workplaceConflictResolutionService.listOpenConflicts).mockReturnValue(
      new Promise(resolve => {
        resolveRows = resolve;
      }),
    );

    const { result } = renderHook(() => useSyncConflictsViewModel());
    expect(result.current.loading).toBe(true);
    expect(result.current.isWorkplaceSynced).toBe(false);

    act(() => {
      delayedSynced.next(true);
    });
    expect(result.current.loading).toBe(true);
    expect(result.current.isWorkplaceSynced).toBe(false);

    await act(async () => {
      resolveRows([]);
    });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.isWorkplaceSynced).toBe(true);
  });

  it('scopes conflicts to the active synced workplace and resets on switch', async () => {
    jest.mocked(workplaceConflictResolutionService.listOpenConflicts).mockResolvedValue([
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

    let resolveBusiness: (rows: SyncConflictRecord[]) => void = () => {};
    jest.mocked(workplaceConflictResolutionService.listOpenConflicts).mockReturnValue(
      new Promise(resolve => {
        resolveBusiness = resolve;
      }),
    );
    mockActiveWorkplace = { id: WP_B, name: 'Business' };
    screen.rerender(React.createElement(SyncConflictsScreen));
    expect(state()).toEqual({ name: 'Business', loading: true, count: 0, ids: [], failed: 0 });
    await act(async () => resolveBusiness([]));

    await waitFor(() =>
      expect(state()).toEqual({ name: 'Business', loading: false, count: 0, ids: [], failed: 0 }),
    );
    expect(workplaceConflictResolutionService.listOpenConflicts).toHaveBeenCalledWith(WP_B);
  });

  it('wires Keep cloud and warns when dependent actions are invalidated', async () => {
    jest.mocked(workplaceConflictResolutionService.keepCloud).mockResolvedValue({
      conflict: makeRecord({ status: 'resolved_cloud' }),
      alreadyResolved: false,
      removedActionIds: [ACT_1],
      releasedActionIds: [],
      preservedActionIds: [],
      invalidatedActions: [
        {
          actionId: ACT_2,
          missingDependencies: [formatRecordKey('account', 'acc-1')],
        },
      ],
    });
    jest
      .mocked(workplaceConflictResolutionService.listOpenConflicts)
      .mockResolvedValueOnce([makeRecord()])
      .mockResolvedValueOnce([]);

    const { result } = renderHook(() => useSyncConflictsViewModel());
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      result.current.onKeepCloud('cnf-1');
    });

    await waitFor(() => expect(result.current.busyConflictId).toBeNull());
    expect(workplaceConflictResolutionService.keepCloud).toHaveBeenCalledWith(WP_A, 'cnf-1');
    expect(result.current.notice?.tone).toBe('warning');
  });

  it('handles Keep mine queued and re-conflicted outcomes via reload', async () => {
    const newerRecord = makeRecord({
      conflictId: 'cnf-newer',
      actionId: ACT_2,
      acceptedRevision: 5,
      acceptedPayloadJson: JSON.stringify(journalPayload('Even newer cloud edit', 'jrn-1', WP_A)),
    });

    let openRows = [makeRecord()];
    jest
      .mocked(workplaceConflictResolutionService.listOpenConflicts)
      .mockImplementation(async () => openRows);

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
    });
    expect(result.current.notice?.message).toContain('queued to sync');

    openRows = [newerRecord];
    jest.mocked(workplaceConflictResolutionService.keepMine).mockResolvedValueOnce({
      outcome: 'reconflicted',
      conflict: makeRecord({ status: 'resolved_mine' }),
      alreadyResolved: false,
      oldActionId: ACT_1,
      newActionId: ACT_2,
      rebasedBaseRevisions: {},
      newerConflict: newerRecord,
      syncResult: null,
    });

    await act(async () => {
      result.current.onKeepMine('cnf-1');
    });

    await waitFor(() => expect(result.current.busyConflictId).toBeNull());
    expect(result.current.notice?.message).toContain('changed again');
    await waitFor(() => expect(result.current.conflicts[0]?.conflictId).toBe('cnf-newer'));
  });

  it('confirms before discarding all conflicts, refreshes, and surfaces info or warning notices', async () => {
    let openRows = [makeRecord(), makeRecord({ conflictId: 'cnf-2', actionId: ACT_2 })];
    jest
      .mocked(workplaceConflictResolutionService.listOpenConflicts)
      .mockImplementation(async () => openRows);
    jest
      .mocked(workplaceConflictResolutionService.discardMyConflicts)
      .mockResolvedValueOnce({
        discardedConflictIds: ['cnf-1', 'cnf-2'],
        removedActionIds: [ACT_1, ACT_2],
        preservedActionIds: [],
        releasedActionIds: [],
        invalidatedActions: [],
      })
      .mockResolvedValueOnce({
        discardedConflictIds: ['cnf-1'],
        removedActionIds: [ACT_1],
        preservedActionIds: [],
        releasedActionIds: [],
        invalidatedActions: [
          {
            actionId: ACT_2,
            missingDependencies: [formatRecordKey('account', 'acc-1')],
          },
        ],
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

    openRows = [];
    const firstConfirm = jest.mocked(confirm.show).mock.calls[0]?.[0];
    await act(async () => {
      firstConfirm?.onConfirm();
    });

    await waitFor(() => expect(result.current.busyAction).toBeNull());
    expect(workplaceConflictResolutionService.discardMyConflicts).toHaveBeenCalledWith(WP_A);
    expect(result.current.notice).toEqual({
      tone: 'info',
      message: SYNC_CONFLICTS_STRINGS.discardMyConflictsSuccess(2),
    });
    await waitFor(() => expect(result.current.conflicts).toEqual([]));

    openRows = [makeRecord()];
    act(() => {
      result.current.retry();
    });
    await waitFor(() => expect(result.current.conflicts).toHaveLength(1));

    act(() => {
      result.current.onDiscardMyConflicts();
    });
    const secondConfirm = jest.mocked(confirm.show).mock.calls[1]?.[0];
    openRows = [];
    await act(async () => {
      secondConfirm?.onConfirm();
    });

    await waitFor(() => expect(result.current.busyAction).toBeNull());
    expect(result.current.notice).toEqual({
      tone: 'warning',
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
