import fs from 'node:fs';
import path from 'node:path';
import { AppConfig } from '@/src/constants/app-config';
import { preferences } from '@/src/services/preferences';
import {
  acknowledgeCurrentPrivacyPolicy,
  formatPrivacyPolicyEffectiveDate,
  hasAcknowledgedCurrentPrivacyPolicy,
  readPrivacyPolicyAcknowledgement,
} from '@/src/services/legal/privacyPolicyAcceptance';

jest.mock('@/src/data/storage/storage', () => {
  const memory = new Map<string, string>();
  return {
    storage: {
      getString: jest.fn((key: string) => memory.get(key)),
      set: jest.fn((key: string, value: string) => memory.set(key, value)),
      remove: jest.fn((key: string) => memory.delete(key)),
    },
  };
});

describe('privacy policy acknowledgement', () => {
  beforeEach(() => {
    preferences.privacy.clearPrivacyPolicyAcknowledgement();
  });

  it('tracks the Phase 1 cloud sync privacy policy version and matches PRIVACY.MD', () => {
    expect(AppConfig.legal.privacyPolicyVersion).toBe('2026-12-04');
    expect(formatPrivacyPolicyEffectiveDate()).toBe('December 4, 2026');

    const policyText = fs.readFileSync(path.join(process.cwd(), 'PRIVACY.MD'), 'utf8');
    expect(policyText).toContain('Effective Date: December 4, 2026');
    expect(policyText).toContain('Last Updated: December 4, 2026');
    expect(policyText).toContain('- December 4, 2026 —');
    expect(policyText).toMatch(/not.*encrypted client-side|without client-side encryption/i);
    expect(policyText).toMatch(/readable by the service/i);
    expect(policyText).toMatch(/Person\.email/);
    expect(policyText).toMatch(/Gmail messages, email inbox records,.*raw email content/i);
  });

  it('accepts only the current policy version and invalidates prior versions', () => {
    preferences.privacy.setPrivacyPolicyAcknowledgement({
      version: AppConfig.legal.privacyPolicyVersion,
      acknowledgedAt: '2026-12-04T00:00:00.000Z',
    });

    expect(hasAcknowledgedCurrentPrivacyPolicy()).toBe(true);

    preferences.privacy.setPrivacyPolicyAcknowledgement({
      version: '2026-11-12',
      acknowledgedAt: '2026-11-12T00:00:00.000Z',
    });

    expect(hasAcknowledgedCurrentPrivacyPolicy()).toBe(false);
  });

  it('fails closed for missing or malformed records', () => {
    expect(readPrivacyPolicyAcknowledgement()).toBeUndefined();

    preferences.privacy.clearPrivacyPolicyAcknowledgement();
    expect(readPrivacyPolicyAcknowledgement()).toBeUndefined();
  });

  it('formats the effective date from the policy version', () => {
    expect(formatPrivacyPolicyEffectiveDate('2026-12-04')).toBe('December 4, 2026');
    expect(formatPrivacyPolicyEffectiveDate('invalid')).toBe('invalid');
  });

  it('writes the current version and acknowledgement timestamp', () => {
    acknowledgeCurrentPrivacyPolicy(new Date('2026-12-04T12:34:56.000Z'));

    expect(readPrivacyPolicyAcknowledgement()).toEqual({
      version: AppConfig.legal.privacyPolicyVersion,
      acknowledgedAt: '2026-12-04T12:34:56.000Z',
    });
    expect(preferences.device.getSnapshot()).not.toHaveProperty('privacyPolicyAcknowledgement');
  });
});
