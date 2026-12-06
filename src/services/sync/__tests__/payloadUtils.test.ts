import { SyncContractValidationError } from '@/src/services/sync/contracts';
import { requiredEpochMs } from '@/src/services/sync/payloadUtils';
import { serializeSyncWorkplace } from '@/src/services/sync/workplaceSyncPayload';
import type { WorkplaceId } from '@/src/types/ids';

test('requiredEpochMs keeps a real timestamp and rejects a missing one', () => {
  expect(requiredEpochMs(1_700_000_000_000, 'workplace.createdAt')).toBe(1_700_000_000_000);
  expect(requiredEpochMs(new Date(1_700_000_000_000), 'workplace.updatedAt')).toBe(
    1_700_000_000_000,
  );
  expect(() => requiredEpochMs(null, 'workplace.createdAt')).toThrow(SyncContractValidationError);
  expect(() => requiredEpochMs(undefined, 'workplace.updatedAt')).toThrow(
    /Missing or invalid timestamp for workplace\.updatedAt/,
  );
  expect(() => requiredEpochMs(Number.NaN, 'workplace.createdAt')).toThrow(
    SyncContractValidationError,
  );
});

test('workplace serialization does not invent timestamps', () => {
  const createdAt = 1_700_000_000_000;
  const updatedAt = createdAt + 5_000;
  expect(
    serializeSyncWorkplace({
      id: 'wp-1' as WorkplaceId,
      name: 'Home',
      icon: 'briefcase',
      defaultCurrencyCode: 'INR',
      createdAt,
      updatedAt,
    }),
  ).toMatchObject({ createdAt, updatedAt });

  expect(() =>
    serializeSyncWorkplace({
      id: 'wp-1' as WorkplaceId,
      name: 'Home',
      defaultCurrencyCode: 'INR',
      createdAt: undefined as unknown as number,
      updatedAt,
    }),
  ).toThrow(/workplace\.createdAt/);
});
