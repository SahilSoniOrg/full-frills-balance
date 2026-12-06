import { conflictFixture, journalRow } from '@/src/testing/syncFixtures';
import { SyncConflictsView } from '@/src/features/settings/components/SyncConflictsView';
import type { SyncConflictsViewModel } from '@/src/features/settings/hooks/useSyncConflictsViewModel';
import { presentSyncConflict } from '@/src/features/settings/utils/syncConflictPresentation';
import { formatSyncAggregateKey, parseSyncActionId } from '@/src/domain/sync/keys';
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
    aggregateKey: formatSyncAggregateKey('journal', entityId),
    entityId,
    conflictReason: deleted ? 'accepted_deletion' : 'revision_mismatch',
  });
  conflict.proposedAction.bundle.entities.journals = [journalRow(description, entityId, WP)];
  return presentSyncConflict(conflict)!;
}
const journalConflict = presentedJournal('jrn-1', 'cnf-journal-1', 'Blue Tokai Coffee');
const cloudDeletedConflict = presentedJournal('jrn-del', 'cnf-deleted-1', 'Team Lunch', true);

function makeVm(overrides: Partial<SyncConflictsViewModel> = {}): SyncConflictsViewModel {
  return {
    workplaceName: 'Personal',
    isWorkplaceSynced: true,
    openConflictCount: 1,
    conflicts: [journalConflict],
    loading: false,
    error: null,
    notice: null,
    busyConflictId: null,
    busyAction: null,
    retry: jest.fn(),
    onKeepCloud: jest.fn(),
    onKeepMine: jest.fn(),
    onDiscardMyConflicts: jest.fn(),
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
      aggregateKey: formatSyncAggregateKey('journal', 'jrn-occ'),
      entityId: 'jrn-occ',
      conflictReason: 'planned_occurrence_diverged',
    });
    conflict.proposedAction.bundle.entities.journals = [journalRow('Payroll', 'jrn-occ', WP)];
    const presented = presentSyncConflict(conflict)!;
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
});
