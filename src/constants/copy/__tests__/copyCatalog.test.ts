import { AppConfig } from '@/src/constants/app-config';
import { getCopyCatalog } from '../copyRegistry';
import {
  COPY_TONE_ORDER,
  DEFAULT_COPY_TONE_ID,
  getActiveCopyTone,
  setActiveCopyTone,
} from '../copyTone';
import { ONBOARDING_STRINGS } from '../domains/onboardingStrings';
import { journalDetailsStrings } from '../domains/journalDetailsStrings';
import React, { useMemo } from 'react';
import { AppText } from '@/src/components/core';
import { useCopyTone } from '@/src/hooks/useCopyTone';
import { preferences } from '@/src/services/preferences';
import { act, cleanup, fireEvent, render, screen } from '@/src/testing/render';
import { Pressable } from 'react-native';

function MemoizedCopyToneProbe() {
  const { copyTone, setCopyTone } = useCopyTone();
  const value = useMemo(() => getCopyCatalog(copyTone).ui.dashboard.shortfall, [copyTone]);
  return React.createElement(
    React.Fragment,
    null,
    React.createElement(AppText, { testID: 'memoized-copy-tone' }, `${copyTone}:${value}`),
    React.createElement(Pressable, {
      testID: 'switch-copy-tone',
      onPress: () => setCopyTone('classic'),
    }),
  );
}

function callSample(fn: (...args: unknown[]) => unknown): unknown {
  const attempts: unknown[][] = [
    [2, 5, 1, 'USD', 'expense', 2, 3],
    ['sample-id-1234', 'sample-text', 'USD', 'expense', 'Food', 2, 3],
    [false, false, false],
    ['sample-id-1234', 2, 3, 4],
    [2, 'sample-text', 'USD', 'expense', 'Food', 2, 3],
  ];
  for (const args of attempts) {
    try {
      const res = fn(...args.slice(0, Math.max(fn.length, 1)));
      if (typeof res === 'string') return res;
    } catch {
      // try next arg shape
    }
  }
  return fn(...Array.from({ length: fn.length }, () => 'sample'));
}

function collectLeaves(obj: unknown, prefix = ''): Map<string, { type: string; value: unknown }> {
  const out = new Map<string, { type: string; value: unknown }>();
  if (typeof obj === 'string' || typeof obj === 'number' || typeof obj === 'boolean') {
    out.set(prefix, { type: typeof obj, value: obj });
    return out;
  }
  if (typeof obj === 'function') {
    out.set(prefix, { type: 'function', value: obj });
    return out;
  }
  if (Array.isArray(obj)) {
    obj.forEach((item, index) => {
      for (const [k, v] of collectLeaves(item, `${prefix}[${index}]`)) {
        out.set(k, v);
      }
    });
    return out;
  }
  if (obj && typeof obj === 'object') {
    for (const key of Object.keys(obj)) {
      const next = prefix ? `${prefix}.${key}` : key;
      const val = (obj as Record<string, unknown>)[key];
      for (const [k, v] of collectLeaves(val, next)) {
        out.set(k, v);
      }
    }
  }
  return out;
}

function getByPath(obj: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((acc, seg) => {
    if (acc && typeof acc === 'object') {
      return (acc as Record<string, unknown>)[seg];
    }
    return undefined;
  }, obj);
}

describe('copyCatalog 4-tone system', () => {
  afterEach(() => {
    setActiveCopyTone(DEFAULT_COPY_TONE_ID);
  });

  it('has structural parity and non-empty strings across all 4 tones', () => {
    const classicLeaves = collectLeaves(getCopyCatalog('classic'));

    for (const tone of COPY_TONE_ORDER) {
      const toneLeaves = collectLeaves(getCopyCatalog(tone));
      expect(toneLeaves.size).toBe(classicLeaves.size);

      for (const [path, classicEntry] of classicLeaves.entries()) {
        const entry = toneLeaves.get(path);
        expect(entry).toBeDefined();
        expect(entry?.type).toBe(classicEntry.type);

        if (entry?.type === 'string') {
          expect(typeof entry.value).toBe('string');
        } else if (entry?.type === 'function') {
          const fn = entry.value as (...args: unknown[]) => unknown;
          const result = callSample(fn);
          if (typeof result !== 'string') {
            throw new Error(`Non-string result at [${tone}] ${path}: ${typeof result}`);
          }
          expect(result.length).toBeGreaterThan(0);
        }
      }
    }
  });

  it('keeps Playful strictly identical to Friendly on all neutral and safety surfaces', () => {
    const friendly = getCopyCatalog('friendly');
    const playful = getCopyCatalog('playful');

    const neutralPaths = [
      'ui.alerts',
      'ui.validation',
      'ui.reportsV2',
      'ui.update',
      'ui.formats',
      'ui.common.incompleteFx',
      'ui.accounts.balanceClassify',
      'ui.accounts.reconciliation',
      'ui.accounts.archive',
      'ui.settings.workplaceManagement',
      'ui.settings.danger',
      'ui.settings.maintenance',
      'ui.settings.smsAlerts',
      'ui.settings.maintenanceDialogs',
      'ui.audit',
      'ui.transactionFlow.validation',
      'ui.transactionFlow.splitEntry.validation',
      'privacyNotice',
      'gmailCapture',
      'cloudAccount',
      'syncConflicts',
    ];

    for (const branchPath of neutralPaths) {
      const fLeaves = collectLeaves(getByPath(friendly, branchPath), branchPath);
      const pLeaves = collectLeaves(getByPath(playful, branchPath), branchPath);
      expect(pLeaves.size).toBe(fLeaves.size);

      for (const [leafPath, fEntry] of fLeaves.entries()) {
        const pEntry = pLeaves.get(leafPath);
        if (fEntry.type === 'function') {
          const fFn = fEntry.value as (...args: unknown[]) => unknown;
          const pFn = pEntry?.value as (...args: unknown[]) => unknown;
          expect(callSample(pFn)).toBe(callSample(fFn));
        } else {
          expect(pEntry?.value).toBe(fEntry.value);
        }
      }
    }
  });

  it('eliminates cryptic Classic jargon across Friendly, Playful, and Minimal', () => {
    const bannedPatterns = [
      /\bworkplaces?\b/i,
      /\bjournals?\b/i,
      /\bassets?\b/i,
      /\bliabilit(y|ies)\b|\bliabil\./i,
      /\bequity\b/i,
      /\breconcil(e|ed|ing|iation)\b/i,
      /\breceivable\b/i,
      /\bpayable\b/i,
      /\bmatchers?\b/i,
      /\bre-?parse\b/i,
      /\bauto-?post(ed)?\b/i,
      /\boccurrences?\b/i,
      /\baudit\s+(log|logs|history|archive)\b/i,
      /\bpurge\s+deleted\b/i,
      /\bposting\s+lines?\b/i,
      /\bbooks\b/i,
      /\bkeep on a leash\b/i,
      /\bprojected room\b/i,
    ];

    const violations: string[] = [];

    for (const tone of ['friendly', 'playful', 'minimal'] as const) {
      const leaves = collectLeaves(getCopyCatalog(tone));
      for (const [path, entry] of leaves.entries()) {
        if (path.includes('wording.options.classic')) continue;
        const text =
          entry.type === 'string'
            ? (entry.value as string)
            : entry.type === 'function'
              ? String(callSample(entry.value as (...args: unknown[]) => unknown))
              : '';
        if (!text) continue;
        for (const re of bannedPatterns) {
          if (re.test(text)) {
            violations.push(`[${tone}] ${path}: ${JSON.stringify(text)} (${re})`);
          }
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it('switches AppConfig.strings and domain proxies live when active tone changes', () => {
    setActiveCopyTone('classic');
    expect(getActiveCopyTone()).toBe('classic');
    expect(AppConfig.strings.journalDetails.title).toBe('Journal details');
    expect(journalDetailsStrings.title).toBe('Journal details');
    expect(ONBOARDING_STRINGS.projectedRoom).toBe('Projected closing balance');

    setActiveCopyTone('friendly');
    expect(AppConfig.strings.journalDetails.title).not.toBe('Journal details');
    expect(journalDetailsStrings.title).toBe(AppConfig.strings.journalDetails.title);
    expect(ONBOARDING_STRINGS.projectedRoom).toBe('Cash left at the end of the forecast');
  });

  it('uses consistent Safe to Spend and shortfall wording across tones', () => {
    const classic = getCopyCatalog('classic').ui.dashboard;
    for (const tone of COPY_TONE_ORDER) {
      const dashboard = getCopyCatalog(tone).ui.dashboard;
      expect(dashboard.shortfall).toBe('Projected shortfall');
      expect(dashboard.shortfallUnit).toBe('short');
      expect(dashboard.shortfallSubtitle).toBe('The forecast reaches a negative balance.');
      expect(dashboard.noDataForBreakdown).toBe(classic.noDataForBreakdown);
      expect(dashboard.safeToSpendExplanation.intro).toBe(classic.safeToSpendExplanation.intro);
      expect(dashboard.safeToSpendExplanation.formulaItems[4]).toBe(
        classic.safeToSpendExplanation.formulaItems[4],
      );
      expect(dashboard.legendDetails.safeDesc(30)).toBe(classic.legendDetails.safeDesc(30));
      expect(dashboard.safeToSpendConstraint.projectedShortfall).toBe('Projected shortfall');
    }
  });

  it('recomputes memoized copy when the Wording preference changes', () => {
    act(() => preferences.clearPreferences());
    render(React.createElement(MemoizedCopyToneProbe));
    expect(screen.getByTestId('memoized-copy-tone').props.children).toBe(
      'friendly:Projected shortfall',
    );

    fireEvent.press(screen.getByTestId('switch-copy-tone'));
    expect(preferences.getSnapshot().copyTone).toBe('classic');
    expect(screen.getByTestId('memoized-copy-tone').props.children).toBe(
      'classic:Projected shortfall',
    );
    cleanup();
    act(() => preferences.clearPreferences());
  });
});
