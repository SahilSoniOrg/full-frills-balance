import SyncConflictsScreen from '@/src/features/settings/components/SyncConflictsScreen';
import { useSyncConflictsViewModel } from '@/src/features/settings/hooks/useSyncConflictsViewModel';
import { confirm } from '@/src/services/feedback/alerts';
import { workplaceConflictResolutionService, type SyncConflictRecord } from '@/src/services/sync';
import { formatSyncAggregateKey, parseSyncActionId } from '@/src/services/sync/outboxContracts';
import { asWorkplaceId, type WorkplaceId } from '@/src/types/ids';
import { act, fireEvent, render, renderHook, waitFor } from '@testing-library/react-native';
import React from 'react';
import { BehaviorSubject } from 'rxjs';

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
  const React = jest.requireActual<typeof import('react')>('react');
  const { Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    SyncConflictsView: ({
      vm,
    }: {
      vm: import('@/src/features/settings/hooks/useSyncConflictsViewModel').SyncConflictsViewModel;
    }) =>
      React.createElement(
        Text,
        { testID: 'conflicts-state', onPress: vm.onDiscardMyConflicts },
        JSON.stringify({
          name: vm.workplaceName,
          loading: vm.loading,
          count: vm.openConflictCount,
          ids: vm.conflicts.map(item => item.conflictId),
        }),
      ),
  };
});

jest.mock('@/src/navigation/AppNavigation', () => ({
  AppNavigation: { toCloudAccount: jest.fn() },
}));

jest.mock('@/src/services/feedback/alerts', () => ({
  confirm: { show: jest.fn() },
}));

jest.mock('@/src/services/sync', () => ({
  ...jest.requireActual('@/src/services/sync/conflictEntityTypes'),
  workplaceConflictResolutionService: {
    isWorkplaceSynced: jest.fn(),
    observeIsWorkplaceSynced: jest.fn(),
    observeOpenConflictCount: jest.fn(),
    listOpenConflicts: jest.fn(),
    keepCloud: jest.fn(),
    keepMine: jest.fn(),
    discardMyConflicts: jest.fn(),
  },
}));

function makeRecord(overrides: Partial<SyncConflictRecord> = {}): SyncConflictRecord {
  return {
    workplaceId: WP_A,
    conflictId: 'cnf-1',
    actionId: ACT_1,
    aggregateKey: formatSyncAggregateKey('journal', 'jrn-1'),
    entityType: 'journal',
    entityId: 'jrn-1',
    status: 'open',
    conflictReason: 'revision_mismatch',
    acceptedRevision: 2,
    acceptedSeq: 10,
    acceptedAt: Date.UTC(2026, 11, 4),
    acceptedByDeviceId: 'dev-1',
    acceptedState: {
      journal: { id: 'jrn-1', description: 'Cloud coffee', totalAmount: 200, currencyCode: 'INR' },
    },
    proposedBaseRevision: 1,
    proposedActionKind: 'journal.upsert',
    proposedAction: {
      kind: 'journal.upsert',
      payload: {
        journal: {
          id: 'jrn-1',
          description: 'Local coffee',
          totalAmount: 250,
          currencyCode: 'INR',
        },
      },
    },
    createdAt: Date.UTC(2026, 11, 4),
    updatedAt: Date.UTC(2026, 11, 4),
    ...overrides,
  };
}

describe('useSyncConflictsViewModel', () => {
  let syncedSubject: BehaviorSubject<boolean>;
  let countSubject: BehaviorSubject<number>;

  beforeEach(() => {
    jest.clearAllMocks();
    mockActiveWorkplace = { id: WP_A, name: 'Personal' };
    syncedSubject = new BehaviorSubject<boolean>(true);
    countSubject = new BehaviorSubject<number>(1);

    jest.mocked(workplaceConflictResolutionService.isWorkplaceSynced).mockResolvedValue(true);
    jest
      .mocked(workplaceConflictResolutionService.observeIsWorkplaceSynced)
      .mockReturnValue(syncedSubject.asObservable());
    jest
      .mocked(workplaceConflictResolutionService.observeOpenConflictCount)
      .mockReturnValue(countSubject.asObservable());
    jest
      .mocked(workplaceConflictResolutionService.listOpenConflicts)
      .mockResolvedValue([makeRecord()]);
  });

  it('scopes conflicts to the active synced workplace and excludes audit logs', async () => {
    jest.mocked(workplaceConflictResolutionService.listOpenConflicts).mockResolvedValue([
      makeRecord({ conflictId: 'cnf-real' }),
      makeRecord({
        conflictId: 'cnf-audit',
        entityType: 'audit',
        entityId: 'aud-1',
        aggregateKey: formatSyncAggregateKey('audit', 'aud-1'),
        proposedActionKind: 'audit.append',
      }),
    ]);

    const screen = render(React.createElement(SyncConflictsScreen));
    const state = () => JSON.parse(screen.getByTestId('conflicts-state').props.children);

    await waitFor(() => expect(state().loading).toBe(false));
    expect(workplaceConflictResolutionService.observeOpenConflictCount).toHaveBeenCalledWith(WP_A);
    expect(state()).toEqual({ name: 'Personal', loading: false, count: 1, ids: ['cnf-real'] });

    fireEvent.press(screen.getByTestId('conflicts-state'));
    const oldConfirmation = jest.mocked(confirm.show).mock.calls[0][0];
    let resolveBusiness: (rows: SyncConflictRecord[]) => void = () => {};
    jest.mocked(workplaceConflictResolutionService.listOpenConflicts).mockReturnValue(
      new Promise(resolve => {
        resolveBusiness = resolve;
      }),
    );
    mockActiveWorkplace = { id: WP_B, name: 'Business' };
    screen.rerender(React.createElement(SyncConflictsScreen));
    expect(state()).toEqual({ name: 'Business', loading: true, count: 0, ids: [] });
    act(() => oldConfirmation.onConfirm());
    expect(workplaceConflictResolutionService.discardMyConflicts).not.toHaveBeenCalled();
    await act(async () => resolveBusiness([]));

    await waitFor(() =>
      expect(state()).toEqual({ name: 'Business', loading: false, count: 0, ids: [] }),
    );
    expect(workplaceConflictResolutionService.listOpenConflicts).toHaveBeenCalledWith(WP_B);
  });

  it('ignores an old load after switching away and back to the same workplace', async () => {
    let resolveOld: (rows: SyncConflictRecord[]) => void = () => {};
    const oldLoad = new Promise<SyncConflictRecord[]>(resolve => {
      resolveOld = resolve;
    });
    jest
      .mocked(workplaceConflictResolutionService.listOpenConflicts)
      .mockReturnValueOnce(oldLoad)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([makeRecord({ conflictId: 'current' })]);

    const screen = render(React.createElement(SyncConflictsScreen));
    const state = () => JSON.parse(screen.getByTestId('conflicts-state').props.children);
    mockActiveWorkplace = { id: WP_B, name: 'Business' };
    screen.rerender(React.createElement(SyncConflictsScreen));
    await waitFor(() => expect(state().loading).toBe(false));
    mockActiveWorkplace = { id: WP_A, name: 'Personal' };
    screen.rerender(React.createElement(SyncConflictsScreen));
    await waitFor(() => expect(state().ids).toEqual(['current']));

    await act(async () => {
      resolveOld([makeRecord({ conflictId: 'stale' })]);
    });
    expect(state().ids).toEqual(['current']);
    screen.unmount();
    expect(syncedSubject.observers).toHaveLength(0);
    expect(countSubject.observers).toHaveLength(0);
  });

  it('wires Keep cloud and surfaces DEPENDENCY_MISSING_AFTER_RESOLUTION', async () => {
    jest.mocked(workplaceConflictResolutionService.keepCloud).mockResolvedValue({
      conflict: makeRecord({ status: 'resolved_cloud' }),
      alreadyResolved: false,
      removedActionIds: [ACT_1],
      releasedActionIds: [],
      invalidatedActions: [
        {
          actionId: ACT_2,
          missingDependency: formatSyncAggregateKey('account', 'acc-1'),
          errorCode: 'DEPENDENCY_MISSING_AFTER_RESOLUTION',
          errorMessage: 'Required record account:acc-1 no longer exists after conflict resolution',
        },
      ],
      appliedAcceptedState: true,
      updatedSettings: null,
      rebuildAccountIds: [],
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
    expect(result.current.invalidatedActions).toHaveLength(1);
    expect(result.current.invalidatedActions[0].errorCode).toBe(
      'DEPENDENCY_MISSING_AFTER_RESOLUTION',
    );
  });

  it('handles Keep mine queued and re-conflicted outcomes, keeping user on updated proposal', async () => {
    const newerRecord = makeRecord({
      conflictId: 'cnf-newer',
      actionId: ACT_2,
      acceptedRevision: 5,
      acceptedState: {
        journal: {
          id: 'jrn-1',
          description: 'Even newer cloud edit',
          totalAmount: 400,
          currencyCode: 'INR',
        },
      },
    });

    // First: queued outcome
    jest.mocked(workplaceConflictResolutionService.keepMine).mockResolvedValueOnce({
      outcome: 'queued',
      conflict: makeRecord({ status: 'resolved_mine' }),
      alreadyResolved: false,
      oldActionId: ACT_1,
      newActionId: ACT_2,
      rebasedBaseRevisions: {},
      releasedActionIds: [],
      invalidatedActions: [],
      createdAuditIds: [],
      newerConflict: null,
      syncResult: null,
    });
    jest
      .mocked(workplaceConflictResolutionService.listOpenConflicts)
      .mockResolvedValueOnce([makeRecord()])
      .mockResolvedValueOnce([makeRecord()]);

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

    // Second: re-conflicted outcome keeps user on updated proposal
    jest.mocked(workplaceConflictResolutionService.keepMine).mockResolvedValueOnce({
      outcome: 'reconflicted',
      conflict: makeRecord({ status: 'resolved_mine' }),
      alreadyResolved: false,
      oldActionId: ACT_1,
      newActionId: ACT_2,
      rebasedBaseRevisions: {},
      releasedActionIds: [],
      invalidatedActions: [],
      createdAuditIds: [],
      newerConflict: newerRecord,
      syncResult: null,
    });
    jest
      .mocked(workplaceConflictResolutionService.listOpenConflicts)
      .mockResolvedValueOnce([newerRecord]);

    await act(async () => {
      result.current.onKeepMine('cnf-1');
    });

    await waitFor(() => expect(result.current.busyConflictId).toBeNull());
    expect(result.current.reconflictedConflictId).toBe('cnf-newer');
    expect(result.current.conflicts[0].conflictId).toBe('cnf-newer');
    expect(result.current.conflicts[0].acceptedRevision).toBe(5);
  });

  it('requires confirmation before Discard my conflicts and preserves unrelated pending edits', async () => {
    jest.mocked(workplaceConflictResolutionService.discardMyConflicts).mockResolvedValue({
      discardedConflictIds: ['cnf-1'],
      removedActionIds: [ACT_1],
      releasedActionIds: [],
      invalidatedActions: [],
      preservedActionIds: [ACT_2],
      updatedSettings: null,
      rebuildAccountIds: [],
    });
    jest
      .mocked(workplaceConflictResolutionService.listOpenConflicts)
      .mockResolvedValueOnce([makeRecord()])
      .mockResolvedValueOnce([]);

    const { result } = renderHook(() => useSyncConflictsViewModel());
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => {
      result.current.onDiscardMyConflicts();
    });

    expect(confirm.show).toHaveBeenCalledWith(
      expect.objectContaining({
        destructive: true,
        message: expect.stringMatching(/Unrelated pending edits will be preserved/i),
      }),
    );
    expect(workplaceConflictResolutionService.discardMyConflicts).not.toHaveBeenCalled();

    const options = jest.mocked(confirm.show).mock.calls[0][0];
    await act(async () => {
      options.onConfirm();
    });

    await waitFor(() => expect(result.current.bulkBusy).toBe(false));
    expect(workplaceConflictResolutionService.discardMyConflicts).toHaveBeenCalledWith(WP_A);
    expect(result.current.notice?.message).toContain('1 unrelated pending edit was preserved');
  });
});
