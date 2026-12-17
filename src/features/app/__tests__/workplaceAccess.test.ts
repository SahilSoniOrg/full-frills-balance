import type { WorkplaceSyncStateRecord } from '@/src/domain/sync/outboxState';
import { workplaceAccess } from '../workplaceAccess';

const linked = (owner: string | null) =>
  ({
    cloudWorkplaceId: 'cloud-space',
    cloudAccountUserId: owner,
    hasPendingPublish: false,
  }) as WorkplaceSyncStateRecord;

describe('Space ownership access', () => {
  it('allows local-only Spaces and matching cloud owners', () => {
    expect(workplaceAccess(undefined, undefined)).toBe('allowed');
    expect(workplaceAccess(linked('owner-a'), 'owner-a')).toBe('allowed');
  });

  it('holds cloud Spaces during a transition or account failure', () => {
    expect(workplaceAccess(linked('owner-a'), undefined)).toBe('checking');
    expect(workplaceAccess(linked('owner-a'), undefined, true)).toBe('account_error');
  });

  it('distinguishes signed out, another account and legacy unknown ownership', () => {
    expect(workplaceAccess(linked('owner-a'), null)).toBe('signed_out');
    expect(workplaceAccess(linked('owner-a'), 'owner-b')).toBe('account_mismatch');
    expect(workplaceAccess(linked(null), 'owner-a')).toBe('owner_unknown');
    expect(workplaceAccess(linked(null), null)).toBe('owner_unknown');
  });
});
