import { SyncConflictsView } from '@/src/features/settings/components/SyncConflictsView';
import type { SyncConflictsViewModel } from '@/src/features/settings/hooks/useSyncConflictsViewModel';
import { presentSyncConflict } from '@/src/features/settings/utils/syncConflictPresentation';
import { formatSyncAggregateKey, parseSyncActionId } from '@/src/services/sync/outboxContracts';
import { render } from '@/src/testing/render';
import { asWorkplaceId } from '@/src/types/ids';
import { fireEvent } from '@testing-library/react-native';
import { Text } from 'react-native';

const WP = asWorkplaceId('11111111-1111-4111-8111-111111111111');
const ACT_1 = parseSyncActionId('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');

const journalConflict = presentSyncConflict({
  workplaceId: WP,
  conflictId: 'cnf-journal-1',
  actionId: ACT_1,
  aggregateKey: formatSyncAggregateKey('journal', 'jrn-1'),
  entityType: 'journal',
  entityId: 'jrn-1',
  status: 'open',
  conflictReason: 'revision_mismatch',
  acceptedRevision: 4,
  acceptedSeq: 12,
  acceptedAt: Date.UTC(2026, 11, 4),
  acceptedByDeviceId: 'dev-a',
  acceptedState: {
    journal: {
      id: 'jrn-1',
      description: 'Coffee',
      totalAmount: 250,
      currencyCode: 'INR',
      status: 'POSTED',
      journalDate: Date.UTC(2026, 11, 2),
      transactionCount: 2,
    },
    rawSecretJson: '{"doNotRender":true}',
  },
  proposedBaseRevision: 3,
  proposedActionKind: 'journal.upsert',
  proposedAction: {
    kind: 'journal.upsert',
    payload: {
      journal: {
        id: 'jrn-1',
        description: 'Blue Tokai Coffee',
        totalAmount: 300,
        currencyCode: 'INR',
        status: 'POSTED',
        journalDate: Date.UTC(2026, 11, 2),
        transactionCount: 2,
      },
      extraDebug: '{"rawPayloadLeak":true}',
    },
  },
  createdAt: Date.UTC(2026, 11, 4),
  updatedAt: Date.UTC(2026, 11, 4),
})!;

const cloudDeletedConflict = presentSyncConflict({
  workplaceId: WP,
  conflictId: 'cnf-deleted-1',
  actionId: ACT_1,
  aggregateKey: formatSyncAggregateKey('journal', 'jrn-del'),
  entityType: 'journal',
  entityId: 'jrn-del',
  status: 'open',
  conflictReason: 'accepted_deletion',
  acceptedRevision: 5,
  acceptedSeq: 15,
  acceptedAt: Date.UTC(2026, 11, 4),
  acceptedByDeviceId: 'dev-a',
  acceptedState: {
    deleted: true,
    journal: { id: 'jrn-del', deletedAt: Date.UTC(2026, 11, 3) },
  },
  proposedBaseRevision: 4,
  proposedActionKind: 'journal.upsert',
  proposedAction: {
    kind: 'journal.upsert',
    payload: {
      journal: {
        id: 'jrn-del',
        description: 'Team Lunch',
        totalAmount: 1200,
        currencyCode: 'INR',
        status: 'POSTED',
      },
    },
  },
  createdAt: Date.UTC(2026, 11, 4),
  updatedAt: Date.UTC(2026, 11, 4),
})!;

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
    expect(screen.getByText(/Upsert/)).toBeTruthy();
    expect(screen.queryByTestId('sync-conflict-comparison-cnf-journal-1')).toBeNull();
    expect(screen.queryByTestId('sync-conflicts-discard-all')).toBeNull();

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

  it('renders error state with retry, empty state, and not-synced state', () => {
    const retry = jest.fn();
    const errorScreen = render(
      <SyncConflictsView
        vm={makeVm({ conflicts: [], openConflictCount: 0, error: 'Network error', retry })}
      />,
    );
    expect(errorScreen.getByText('Network error')).toBeTruthy();
    fireEvent.press(errorScreen.getByText('Try again'));
    expect(retry).toHaveBeenCalledTimes(1);

    const emptyScreen = render(
      <SyncConflictsView vm={makeVm({ conflicts: [], openConflictCount: 0 })} />,
    );
    expect(emptyScreen.getByText('No sync conflicts')).toBeTruthy();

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
    fireEvent.press(notSyncedScreen.getByText('Open Cloud Account'));
    expect(onOpenCloudAccount).toHaveBeenCalledTimes(1);
  });
});
