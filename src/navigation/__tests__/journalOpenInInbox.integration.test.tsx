import React from 'react';
import { act, fireEvent, render, waitFor } from '@/src/testing/render';
import { database } from '@/src/data/database/Database';
import DeviceSmsInboxRecord from '@/src/data/models/DeviceSmsInboxRecord';
import TransactionInboxRecord from '@/src/data/models/TransactionInboxRecord';
import { JournalDetailsScreen } from '@/src/features/journal';
import { TransactionInboxScreen } from '@/src/features/settings';
import { WorkplaceContext, type WorkplaceContextType } from '@/src/contexts/WorkplaceContext';
import { AppConfig } from '@/src/constants';
import { smsService } from '@/src/services/sms-service';
import {
  resetSmsTestDb,
  seedExpenseJournal,
  seedInboxRecord,
  seedSmsTestAccounts,
  SMS_TEST_WORKPLACE,
} from '@/src/testing/smsTestHarness';
import { InboxParseStatus, InboxProcessingStatus, TransactionDirection } from '@/src/types/enums';
import { Icon } from '@/src/types/domainIcons';
import type { JournalId } from '@/src/types/ids';
import { FlatList } from 'react-native';

let mockRouteParams: Record<string, string> = {};
const mockPush = jest.fn((href: unknown) => {
  const url = typeof href === 'string' ? href : '';
  const query = url.includes('?') ? url.split('?')[1] : '';
  const parsed: Record<string, string> = {};
  new URLSearchParams(query).forEach((value, key) => {
    parsed[key] = value;
  });
  mockRouteParams = parsed;
});

jest.mock('expo-router', () => ({
  router: {
    back: jest.fn(),
    canGoBack: jest.fn(() => true),
    push: (href: unknown) => mockPush(href),
    replace: jest.fn(),
    dismissAll: jest.fn(),
    dismissTo: jest.fn(),
    navigate: jest.fn(),
    setParams: jest.fn((next: Record<string, string | undefined>) => {
      const copy = { ...mockRouteParams };
      for (const [key, value] of Object.entries(next)) {
        if (value === undefined) delete copy[key];
        else copy[key] = value;
      }
      mockRouteParams = copy;
    }),
  },
  useFocusEffect: (effect: () => void | (() => void)) =>
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('react').useEffect(effect, [effect]),
  useRouter: () => ({ push: mockPush, replace: jest.fn(), back: jest.fn() }),
  useNavigation: () => ({ isFocused: () => true }),
  useIsFocused: () => true,
  useLocalSearchParams: () => mockRouteParams,
  useGlobalSearchParams: () => mockRouteParams,
  usePathname: () => '/',
  Link: 'Link',
  Stack: { Screen: 'Screen' },
}));

// Keep real analytics exports (used at module load by gmailSyncService).

const workplaceValue: WorkplaceContextType = {
  workplaceId: SMS_TEST_WORKPLACE,
  activeWorkplace: {
    id: SMS_TEST_WORKPLACE,
    name: 'Test Books',
    icon: Icon.Wallet,
    defaultCurrencyCode: 'INR',
  },
  defaultCurrencyCode: 'INR',
  isSwitchingWorkplace: false,
  workplaceSwitchError: null,
  setWorkplaceId: jest.fn().mockResolvedValue(undefined),
  deleteWorkplace: jest.fn().mockResolvedValue({ status: 'committed', warnings: [] }),
};

function renderWithWorkplace(ui: React.ReactElement) {
  return render(<WorkplaceContext.Provider value={workplaceValue}>{ui}</WorkplaceContext.Provider>);
}

describe('Journal Details -> Open in SMS inbox integration', () => {
  let cashId: string;
  let expenseId: string;
  const baseDate = 1_750_000_000_000;

  let recentImportedJournalId: JournalId;
  let recentImportedSourceId: string;

  let olderImportedJournalId: JournalId;
  let olderImportedSourceId: string;

  let olderEmailJournalId: JournalId;
  let olderEmailSourceId: string;

  let multiLinkedJournalId: JournalId;
  let multiLinkedSourceA: string;
  let multiLinkedSourceB: string;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockRouteParams = {};
    await resetSmsTestDb();
    ({ cashId, expenseId } = await seedSmsTestAccounts());

    // Unrelated pending, duplicate, and failed items so Pending tab is non-empty.
    for (let i = 0; i < 4; i += 1) {
      await seedInboxRecord({
        deviceSourceId: `pending-sms-${i}`,
        senderAddress: 'ICICIBK',
        rawBody: `Pending INR ${100 + i} spent`,
        parsedAmount: 100 + i,
        processingStatus: InboxProcessingStatus.PENDING,
        inputDate: baseDate + 10_000 - i * 1_000,
      });
    }
    await seedInboxRecord({
      deviceSourceId: 'dup-sms-0',
      senderAddress: 'AXISBK',
      rawBody: 'Duplicate INR 450 spent',
      parsedAmount: 450,
      processingStatus: InboxProcessingStatus.DUPLICATE_FLAGGED,
      inputDate: baseDate + 9_500,
    });
    await seedInboxRecord({
      deviceSourceId: 'failed-sms-0',
      senderAddress: 'SBIBANK',
      rawBody: 'Unparsed bank alert',
      processingStatus: InboxProcessingStatus.PARSE_FAILED,
      inputDate: baseDate + 9_200,
    });

    // 35 processed/auto-posted items (newest first: index 0 is newest, index 34 is oldest).
    for (let i = 0; i < 35; i += 1) {
      const itemDate = baseDate - i * 60_000;
      const isAuto = i % 2 === 1;
      const status = isAuto ? InboxProcessingStatus.AUTO_POSTED : InboxProcessingStatus.IMPORTED;
      const journal = await seedExpenseJournal({
        cashId,
        expenseId,
        amount: 200 + i,
        description: `Processed Coffee ${i}`,
        journalDate: itemDate,
      });

      if (i === 31) {
        // Older email item beyond first page (PAGE_SIZE = 25).
        olderEmailSourceId = `email-processed-${i}`;
        olderEmailJournalId = journal.id;
        await database.write(async () => {
          await database.collections
            .get<TransactionInboxRecord>('transaction_inbox_records')
            .create(record => {
              record.workplaceId = SMS_TEST_WORKPLACE;
              record.channel = 'email';
              record.deviceSourceId = olderEmailSourceId;
              record.senderAddress = 'alerts@bank.example';
              record.inputDate = itemDate;
              record.inputFingerprint = `fp-${olderEmailSourceId}`;
              record.parseStatus = InboxParseStatus.PARSED;
              record.parsedAmount = 200 + i;
              record.parsedCurrencyCode = 'INR';
              record.parsedMerchant = 'Older Email Cafe';
              record.direction = TransactionDirection.DEBIT;
              record.processingStatus = InboxProcessingStatus.IMPORTED;
              record.linkedJournalId = journal.id;
              record.metadataJson = JSON.stringify({
                emailSubject: 'Card charge alert',
                gmailMessageId: 'gmail-older-31',
              });
              record.firstSeenAt = itemDate;
              record.lastScannedAt = itemDate;
            });
        });
        continue;
      }

      const sourceId = `processed-sms-${i}`;
      // Seed device SMS backing record for even items to mirror real Android device projection.
      if (i % 2 === 0) {
        await database.write(async () => {
          await database.collections
            .get<DeviceSmsInboxRecord>('device_sms_inbox_records')
            .create(device => {
              device.deviceSourceId = sourceId;
              device.senderAddress = 'HDFCBK';
              device.rawBody = `Rs.${200 + i}.00 debited at Merchant ${i}`;
              device.inputDate = itemDate;
              device.inputFingerprint = `fp-${sourceId}`;
              device.parseStatus = InboxParseStatus.PARSED;
              device.parsedAmount = 200 + i;
              device.parsedCurrencyCode = 'INR';
              device.parsedMerchant = `Merchant ${i}`;
              device.direction = TransactionDirection.DEBIT;
              device.reviewStatesJson = '{}';
              device.notificationState = 'none';
              device.notificationOrigin = 'manual';
              device.firstSeenAt = itemDate;
              device.lastScannedAt = itemDate;
            });
        });
      }

      await seedInboxRecord({
        deviceSourceId: sourceId,
        senderAddress: 'HDFCBK',
        rawBody: `Rs.${200 + i}.00 debited at Merchant ${i}`,
        parsedAmount: 200 + i,
        processingStatus: status,
        linkedJournalId: journal.id,
        inputDate: itemDate,
      });

      if (i === 2) {
        recentImportedJournalId = journal.id;
        recentImportedSourceId = sourceId;
      }
      if (i === 30) {
        olderImportedJournalId = journal.id;
        olderImportedSourceId = sourceId;
      }
    }

    // Multi-linked journal with two inbox records (SMS + Voice) near index 5.
    const multiDate = baseDate - 4_500;
    const multiJournal = await seedExpenseJournal({
      cashId,
      expenseId,
      amount: 777,
      description: 'Multi-source dinner',
      journalDate: multiDate,
    });
    multiLinkedJournalId = multiJournal.id;
    multiLinkedSourceA = 'multi-sms-a';
    multiLinkedSourceB = 'multi-voice-b';
    await seedInboxRecord({
      deviceSourceId: multiLinkedSourceA,
      senderAddress: 'HDFCBK',
      rawBody: 'Rs.777 debited for Multi-source dinner',
      parsedAmount: 777,
      processingStatus: InboxProcessingStatus.AUTO_POSTED,
      linkedJournalId: multiJournal.id,
      inputDate: multiDate,
    });
    await database.write(async () => {
      await database.collections
        .get<TransactionInboxRecord>('transaction_inbox_records')
        .create(record => {
          record.workplaceId = SMS_TEST_WORKPLACE;
          record.channel = 'voice';
          record.deviceSourceId = multiLinkedSourceB;
          record.senderAddress = 'Voice';
          record.rawBody = 'Spent 777 on dinner';
          record.inputDate = multiDate - 1_000;
          record.inputFingerprint = `fp-${multiLinkedSourceB}`;
          record.parseStatus = InboxParseStatus.PARSED;
          record.parsedAmount = 777;
          record.parsedCurrencyCode = 'INR';
          record.parsedMerchant = 'Dinner Voice';
          record.direction = TransactionDirection.DEBIT;
          record.processingStatus = InboxProcessingStatus.IMPORTED;
          record.linkedJournalId = multiJournal.id;
          record.firstSeenAt = multiDate - 1_000;
          record.lastScannedAt = multiDate - 1_000;
        });
    });
  }, 30000);

  async function openInboxFromJournalDetails(journalId: JournalId) {
    mockRouteParams = { journalId };
    const detailsView = renderWithWorkplace(<JournalDetailsScreen />);
    const sourceRow = await detailsView.findByTestId('journal-source-row');
    fireEvent.press(sourceRow);

    const openBtn = await detailsView.findByText(AppConfig.strings.journalDetails.inbox);
    fireEvent.press(openBtn);

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledTimes(1);
    });

    detailsView.unmount();
  }

  it('opens Processed tab and highlights the linked SMS from a recent journal', async () => {
    await openInboxFromJournalDetails(recentImportedJournalId);

    const inboxView = renderWithWorkplace(<TransactionInboxScreen />);

    await waitFor(() => {
      expect(inboxView.getByTestId(`inbox-item-${recentImportedSourceId}`)).toBeTruthy();
    });

    // Must not show unrelated pending SMS items on the screen.
    expect(inboxView.queryByTestId('inbox-item-pending-sms-0')).toBeNull();
    expect(
      inboxView.getByTestId(`inbox-item-${recentImportedSourceId}`).props.accessibilityState,
    ).toMatchObject({ selected: true });

    inboxView.unmount();
  });

  it('auto-loads past page size (25) and scrolls to an older linked SMS item', async () => {
    const scrollSpy = jest
      .spyOn(FlatList.prototype, 'scrollToIndex')
      .mockImplementation(() => undefined);

    try {
      await openInboxFromJournalDetails(olderImportedJournalId);

      const inboxView = renderWithWorkplace(<TransactionInboxScreen />);

      await waitFor(
        () => {
          expect(inboxView.getByTestId(`inbox-item-${olderImportedSourceId}`)).toBeTruthy();
        },
        { timeout: 10000 },
      );

      fireEvent(inboxView.UNSAFE_getByType(FlatList), 'layout', {
        nativeEvent: { layout: { x: 0, y: 0, width: 320, height: 640 } },
      });

      expect(
        inboxView.getByTestId(`inbox-item-${olderImportedSourceId}`).props.accessibilityState,
      ).toMatchObject({ selected: true });
      await waitFor(() => {
        expect(scrollSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            index: expect.any(Number),
          }),
        );
      });

      inboxView.unmount();
    } finally {
      scrollSpy.mockRestore();
    }
  });

  it('opens and highlights an older linked Email inbox item', async () => {
    await openInboxFromJournalDetails(olderEmailJournalId);

    const inboxView = renderWithWorkplace(<TransactionInboxScreen />);

    await waitFor(
      () => {
        expect(inboxView.getByTestId(`inbox-item-${olderEmailSourceId}`)).toBeTruthy();
      },
      { timeout: 10000 },
    );

    expect(
      inboxView.getByTestId(`inbox-item-${olderEmailSourceId}`).props.accessibilityState,
    ).toMatchObject({ selected: true });

    inboxView.unmount();
  });

  it('highlights all linked inbox items when a journal has multiple linked sources', async () => {
    await openInboxFromJournalDetails(multiLinkedJournalId);

    const inboxView = renderWithWorkplace(<TransactionInboxScreen />);

    await waitFor(() => {
      expect(inboxView.getByTestId(`inbox-item-${multiLinkedSourceA}`)).toBeTruthy();
      expect(inboxView.getByTestId(`inbox-item-${multiLinkedSourceB}`)).toBeTruthy();
    });

    expect(
      inboxView.getByTestId(`inbox-item-${multiLinkedSourceA}`).props.accessibilityState,
    ).toMatchObject({ selected: true });
    expect(
      inboxView.getByTestId(`inbox-item-${multiLinkedSourceB}`).props.accessibilityState,
    ).toMatchObject({ selected: true });

    inboxView.unmount();
  });

  it('clears the source row on Journal Details when the linked SMS is unlinked in the inbox', async () => {
    mockRouteParams = { journalId: recentImportedJournalId };
    const detailsView = renderWithWorkplace(<JournalDetailsScreen />);

    const sourceRow = await detailsView.findByTestId('journal-source-row');
    expect(sourceRow).toBeTruthy();

    const linked = await smsService.findAllByLinkedJournalId(
      SMS_TEST_WORKPLACE,
      recentImportedJournalId,
    );
    expect(linked).toHaveLength(1);

    await act(async () => {
      await smsService.unlinkFromJournal(SMS_TEST_WORKPLACE, linked[0].id);
    });

    await waitFor(() => {
      expect(detailsView.queryByTestId('journal-source-row')).toBeNull();
    });

    detailsView.unmount();
  });

  it('clears the focus highlight when the user switches inbox filters manually and ignores sheet close without action', async () => {
    mockRouteParams = { journalId: recentImportedJournalId };
    const detailsView = renderWithWorkplace(<JournalDetailsScreen />);
    fireEvent.press(await detailsView.findByTestId('journal-source-row'));
    const closeTargets = await detailsView.findAllByLabelText(
      AppConfig.strings.journalDetails.closeSms,
    );
    fireEvent.press(closeTargets[closeTargets.length - 1]);
    expect(mockPush).not.toHaveBeenCalled();
    detailsView.unmount();

    await openInboxFromJournalDetails(recentImportedJournalId);
    const inboxView = renderWithWorkplace(<TransactionInboxScreen />);

    await waitFor(() => {
      expect(inboxView.getByTestId(`inbox-item-${recentImportedSourceId}`)).toBeTruthy();
    });
    expect(
      inboxView.getByTestId(`inbox-item-${recentImportedSourceId}`).props.accessibilityState,
    ).toMatchObject({ selected: true });

    fireEvent.press(inboxView.getByTestId('inbox-filter-pending'));
    await waitFor(() => {
      expect(inboxView.getByTestId('inbox-item-pending-sms-0')).toBeTruthy();
    });

    fireEvent.press(inboxView.getByTestId('inbox-filter-processed'));
    await waitFor(() => {
      expect(inboxView.getByTestId(`inbox-item-${recentImportedSourceId}`)).toBeTruthy();
    });
    expect(
      inboxView.getByTestId(`inbox-item-${recentImportedSourceId}`).props.accessibilityState,
    ).toBeUndefined();

    inboxView.unmount();
  });
});
