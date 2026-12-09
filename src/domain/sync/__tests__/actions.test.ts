import { parsePullChangesResponse, parsePushActionsResponse } from '../actions';
import { asWorkplaceId } from '@/src/types/ids';
import { AccountType } from '@/src/types/enums';
import { asAccountId } from '@/src/types/ids';

const workplaceId = asWorkplaceId('44444444-4444-4444-8444-444444444444');
const deviceId = '018f7c20-0001-7000-8000-0000000000aa';
const userId = '018f7c20-0001-7000-8000-0000000000bb';
const actionId = '018f7c20-0001-7000-8000-0000000000cc';

const accountPayload = {
  id: asAccountId('acc-bank'),
  workplaceId,
  name: 'Bank',
  accountType: AccountType.ASSET,
  accountSubtype: null,
  currencyCode: 'INR',
  parentAccountId: null,
  description: null,
  icon: null,
  color: null,
  orderNum: null,
  reconciledAt: null,
  archivedAt: null,
  createdAt: 1,
  updatedAt: 1,
  deletedAt: null,
  metadata: null,
};

test('parses flat pull changes response with records, auditEvents, and nullable nextAfterSeq', () => {
  const parsed = parsePullChangesResponse({
    workplaceId,
    checkpoint: 5,
    hasMore: false,
    nextAfterSeq: 4,
    records: [
      {
        recordKey: 'account:acc-bank',
        revision: 2,
        serverSeq: 4,
        deleted: false,
        payload: accountPayload,
      },
    ],
    auditEvents: [
      {
        id: 'audit-1',
        serverSeq: 4,
        actingUserId: userId,
        originDeviceId: deviceId,
        serverAcceptedAt: 100,
        payload: {
          entityType: 'account',
          entityId: 'acc-bank',
          action: 'UPDATE',
          changes: '{}',
          timestamp: 1,
          createdAt: 1,
          source: null,
          eventType: null,
          correlationId: null,
        },
      },
    ],
  });

  expect(parsed.workplaceId).toBe(workplaceId);
  expect(parsed.checkpoint).toBe(5);
  expect(parsed.hasMore).toBe(false);
  expect(parsed.nextAfterSeq).toBe(4);
  expect(parsed.records).toHaveLength(1);
  expect(parsed.records[0]?.entityType).toBe('account');
  expect(parsed.auditEvents).toHaveLength(1);
  expect(parsed).not.toHaveProperty('incarnationId');
  expect(parsed).not.toHaveProperty('entries');
});

test('allows null nextAfterSeq when hasMore is false', () => {
  const parsed = parsePullChangesResponse({
    workplaceId,
    checkpoint: 1,
    hasMore: false,
    nextAfterSeq: null,
    records: [],
    auditEvents: [],
  });
  expect(parsed.nextAfterSeq).toBeNull();
});

test('rejects hasMore pages without records/audits or nextAfterSeq', () => {
  expect(() =>
    parsePullChangesResponse({
      workplaceId,
      checkpoint: 3,
      hasMore: true,
      nextAfterSeq: null,
      records: [
        {
          recordKey: 'account:acc-bank',
          revision: 1,
          serverSeq: 2,
          deleted: false,
          payload: accountPayload,
        },
      ],
      auditEvents: [],
    }),
  ).toThrow(/Invalid pull checkpoint/);

  expect(() =>
    parsePullChangesResponse({
      workplaceId,
      checkpoint: 3,
      hasMore: true,
      nextAfterSeq: 2,
      records: [],
      auditEvents: [],
    }),
  ).toThrow(/Invalid pull checkpoint/);
});

test('rejects pull records or audits past the checkpoint', () => {
  expect(() =>
    parsePullChangesResponse({
      workplaceId,
      checkpoint: 2,
      hasMore: false,
      nextAfterSeq: 3,
      records: [
        {
          recordKey: 'account:acc-bank',
          revision: 1,
          serverSeq: 3,
          deleted: false,
          payload: accountPayload,
        },
      ],
      auditEvents: [],
    }),
  ).toThrow(/Invalid pull checkpoint/);
});

test('parses applied and conflict push results without rejected_dependency or duplicate_conflict', () => {
  const applied = parsePushActionsResponse({
    workplaceId,
    results: [
      {
        actionId,
        status: 'applied',
        serverSeq: 2,
        serverAcceptedAt: 10,
        actingUserId: userId,
        newRevisions: { 'account:acc-bank': 2 },
        acceptedAuditIds: ['audit-1'],
      },
    ],
  });
  expect(applied.results[0]?.status).toBe('applied');

  const duplicate = parsePushActionsResponse({
    workplaceId,
    results: [
      {
        actionId,
        status: 'duplicate_idempotent',
        serverSeq: 2,
        serverAcceptedAt: 10,
        actingUserId: userId,
        newRevisions: { 'account:acc-bank': 2 },
        acceptedAuditIds: [],
      },
    ],
  });
  expect(duplicate.results[0]?.status).toBe('duplicate_idempotent');

  expect(() =>
    parsePushActionsResponse({
      workplaceId,
      results: [
        {
          actionId,
          status: 'rejected_dependency',
          missingDependency: 'account:acc-bank',
          errorCode: 'MISSING_DEPENDENCY',
          errorMessage: 'missing',
        },
      ],
    }),
  ).toThrow(/Invalid push action result status/);
});
