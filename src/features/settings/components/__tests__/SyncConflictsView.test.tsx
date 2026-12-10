import { conflictFixture, journalPayload } from '@/src/testing/syncFixtures';
import { SyncConflictsView } from '@/src/features/settings/components/SyncConflictsView';
import type { SyncConflictsViewModel } from '@/src/features/settings/hooks/useSyncConflictsViewModel';
import { presentSyncConflicts } from '@/src/features/settings/utils/syncConflictPresentation';
import { formatRecordKey, parseSyncActionId } from '@/src/domain/sync/keys';
import { render } from '@/src/testing/render';
import { asWorkplaceId } from '@/src/types/ids';
import { fireEvent } from '@testing-library/react-native';
import { Text } from 'react-native';

const WP = asWorkplaceId('11111111-1111-4111-8111-111111111111');
const ACT_1 = parseSyncActionId('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');

function presentedJournal(
  entityId: string,
  conflictId: string,
  description: string,
  deleted = false,
) {
  const conflict = conflictFixture({
    workplaceId: WP,
    conflictId,
    actionId: ACT_1,
    recordKey: formatRecordKey('journal', entityId),
    entityId,
    conflictReason: deleted ? 'accepted_deletion' : 'revision_mismatch',
    acceptedDeleted: deleted,
    proposed: { deleted: false, payload: journalPayload(description, entityId, WP) },
  });
  const presented = presentSyncConflicts([conflict])[0];
  if (!presented) throw new Error('Expected a presented conflict');
  return presented;
}
const journalConflict = presentedJournal('jrn-1', 'cnf-journal-1', 'Blue Tokai Coffee');
const cloudDeletedConflict = presentedJournal('jrn-del', 'cnf-deleted-1', 'Team Lunch', true);

function makeVm(overrides: Partial<SyncConflictsViewModel> = {}): SyncConflictsViewModel {
  const conflicts = overrides.conflicts ?? [journalConflict];
  const failedActions = overrides.failedActions ?? [];
  return {
    workplaceName: 'Personal',
    isWorkplaceSynced: true,
    openConflictCount: conflicts.length,
    totalIssueCount: conflicts.length + failedActions.length,
    blockedEditCount: 0,
    conflicts,
    failedActions,
    loading: false,
    error: null,
    notice: null,
    busyConflictId: null,
    busyAction: null,
    retry: jest.fn(),
    onKeepCloud: jest.fn(),
    onKeepMine: jest.fn(),
    onDiscardMyConflicts: jest.fn(),
    onDiscardFailedAction: jest.fn(),
    onOpenCloudAccount: jest.fn(),
    ...overrides,
  };
}

describe('SyncConflictsView', () => {
  it('renders summary cards, triggers Keep cloud/Keep mine, and never dumps raw JSON', () => {
    const vm = makeVm();
    const screen = render(<SyncConflictsView vm={vm} />);

    expect(screen.getByText('1 open conflict in Personal')).toBeTruthy();
    expect(screen.getByText('Transaction')).toBeTruthy();
    expect(screen.getByText('Changed on another device')).toBeTruthy();
    expect(screen.getByTestId('sync-conflict-title-cnf-journal-1').props.children).toBe(
      'Blue Tokai Coffee',
    );
    expect(screen.getByText(/Edit/)).toBeTruthy();
    expect(screen.queryByTestId('sync-conflict-comparison-cnf-journal-1')).toBeNull();
    fireEvent.press(screen.getByTestId('sync-conflicts-discard-all'));
    expect(vm.onDiscardMyConflicts).toHaveBeenCalledTimes(1);

    fireEvent.press(screen.getByTestId('sync-conflict-keep-cloud-cnf-journal-1'));
    expect(vm.onKeepCloud).toHaveBeenCalledWith('cnf-journal-1');

    fireEvent.press(screen.getByTestId('sync-conflict-keep-mine-cnf-journal-1'));
    expect(vm.onKeepMine).toHaveBeenCalledWith('cnf-journal-1');

    const renderedText = screen
      .UNSAFE_getAllByType(Text)
      .map(node => node.children.filter(c => typeof c === 'string').join(''))
      .join('\n');
    expect(renderedText).not.toContain('doNotRender');
    expect(renderedText).not.toContain('rawPayloadLeak');
    expect(renderedText).not.toContain('{"');
  });

  it('shows clear cloud deletion labels and reinstatement guidance', () => {
    const vm = makeVm({
      conflicts: [cloudDeletedConflict],
      openConflictCount: 1,
    });
    const screen = render(<SyncConflictsView vm={vm} />);

    expect(screen.getAllByText('Deleted in cloud').length).toBeGreaterThan(0);
    expect(screen.getByTestId('sync-conflict-cloud-deleted-notice-cnf-deleted-1')).toBeTruthy();
    expect(screen.getByText(/Keeping your version will reinstate it if valid/i)).toBeTruthy();
  });

  it('disables Keep mine for diverged planned occurrences', () => {
    const conflict = conflictFixture({
      workplaceId: WP,
      conflictId: 'cnf-occ-1',
      actionId: ACT_1,
      recordKey: formatRecordKey('journal', 'jrn-occ'),
      entityId: 'jrn-occ',
      conflictReason: 'planned_occurrence_diverged',
      proposed: { deleted: false, payload: journalPayload('Payroll', 'jrn-occ', WP) },
    });
    const presented = presentSyncConflicts([conflict])[0];
    if (!presented) throw new Error('Expected a presented conflict');
    expect(presented.supportsKeepMine).toBe(false);

    const vm = makeVm({ conflicts: [presented], openConflictCount: 1 });
    const screen = render(<SyncConflictsView vm={vm} />);
    expect(screen.getByTestId('sync-conflict-keep-mine-unavailable-cnf-occ-1')).toBeTruthy();
    expect(screen.getByTestId('sync-conflict-keep-mine-cnf-occ-1')).toBeDisabled();
    fireEvent.press(screen.getByTestId('sync-conflict-keep-mine-cnf-occ-1'));
    expect(vm.onKeepMine).not.toHaveBeenCalled();
  });

  it('renders error state with retry, empty state, and not-synced state', () => {
    const retry = jest.fn();
    const errorScreen = render(
      <SyncConflictsView
        vm={makeVm({ conflicts: [], openConflictCount: 0, error: 'Network error', retry })}
      />,
    );
    expect(errorScreen.getByText('Network error')).toBeTruthy();
    expect(errorScreen.queryByTestId('sync-conflicts-discard-all')).toBeNull();
    fireEvent.press(errorScreen.getByText('Try again'));
    expect(retry).toHaveBeenCalledTimes(1);

    const loadingScreen = render(<SyncConflictsView vm={makeVm({ loading: true })} />);
    expect(loadingScreen.queryByTestId('sync-conflicts-discard-all')).toBeNull();

    const emptyScreen = render(
      <SyncConflictsView vm={makeVm({ conflicts: [], openConflictCount: 0 })} />,
    );
    expect(emptyScreen.getByText('No sync conflicts')).toBeTruthy();
    expect(emptyScreen.queryByTestId('sync-conflicts-discard-all')).toBeNull();

    const onOpenCloudAccount = jest.fn();
    const notSyncedScreen = render(
      <SyncConflictsView
        vm={makeVm({
          isWorkplaceSynced: false,
          conflicts: [],
          openConflictCount: 0,
          onOpenCloudAccount,
        })}
      />,
    );
    expect(notSyncedScreen.getByText('Sync is not enabled here')).toBeTruthy();
    expect(notSyncedScreen.queryByTestId('sync-conflicts-discard-all')).toBeNull();
    fireEvent.press(notSyncedScreen.getByText('Open Cloud Account'));
    expect(onOpenCloudAccount).toHaveBeenCalledTimes(1);
  });

  it('renders LOCAL_ONLY_DIVERGENCE and validation failed actions with discard controls (UI-05)', () => {
    const onDiscardFailedAction = jest.fn();
    const localOnlyActionId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const missingDepActionId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    const vm = makeVm({
      conflicts: [],
      openConflictCount: 2,
      failedActions: [
        {
          actionId: localOnlyActionId,
          entityLabel: 'Transaction',
          recordTitle: 'Blue Tokai Coffee',
          extraRecordCount: 0,
          warningTitle: 'Validation failed',
          warningMessage: 'This edit could not be applied.',
        },
        {
          actionId: missingDepActionId,
          entityLabel: 'Account',
          recordTitle: 'Travel Wallet',
          extraRecordCount: 0,
          warningTitle: 'Missing related item',
          warningMessage: 'This change depends on an item that no longer exists.',
        },
      ],
      onDiscardFailedAction,
    });
    const screen = render(<SyncConflictsView vm={vm} />);

    expect(screen.getByTestId(`sync-failed-action-${localOnlyActionId}`)).toBeTruthy();
    expect(screen.getByTestId(`sync-failed-action-${missingDepActionId}`)).toBeTruthy();
    expect(screen.queryByText('No sync conflicts')).toBeNull();

    fireEvent.press(screen.getByTestId(`sync-failed-action-discard-${localOnlyActionId}`));
    expect(onDiscardFailedAction).toHaveBeenCalledWith(localOnlyActionId);

    fireEvent.press(screen.getByTestId(`sync-failed-action-discard-${missingDepActionId}`));
    expect(onDiscardFailedAction).toHaveBeenCalledWith(missingDepActionId);
  });
});
