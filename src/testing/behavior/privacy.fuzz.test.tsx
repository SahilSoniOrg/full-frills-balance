import { MoneyText } from '@/src/components/shared/MoneyText';
import { PrivacyToggleButton } from '@/src/components/shared/PrivacyToggleButton';
import {
  PrimaryPrivacyScopeStoreProvider,
  PrivacyScopeProvider,
} from '@/src/contexts/PrivacyScope';
import { storage } from '@/src/data/storage/storage';
import { preferences } from '@/src/services/preferences';
import { act, fireEvent, render } from '@/src/testing/render';
import { View } from 'react-native';
import { explore } from './explore';
import { withLeakGuard } from './leakGuard';

function collectText(node: { children: unknown[] }): string {
  return node.children
    .map(child => {
      if (typeof child === 'string' || typeof child === 'number') return String(child);
      if (child && typeof child === 'object' && 'children' in child) {
        return collectText(child as { children: unknown[] });
      }
      return '';
    })
    .join('');
}

describe('Privacy scope & masking leak fuzzing', () => {
  it('never leaks numeric amounts when privacy mode is active and isolates sibling tab scopes', async () => {
    await withLeakGuard(async () => {
      storage.clearAll();
      preferences.privacy.setIsPrivacyMode(false);

      let globalPrivacy = false;
      let accountsOverride: boolean | null = null;
      let activityOverride: boolean | null = null;

      const ui = render(
        <PrimaryPrivacyScopeStoreProvider>
          <PrivacyScopeProvider scopeKey="accounts">
            <View testID="accounts-pane">
              <PrivacyToggleButton testID="accounts-toggle" />
              <MoneyText testID="accounts-amount" amount={48192.37} currencyCode="USD" />
            </View>
          </PrivacyScopeProvider>
          <PrivacyScopeProvider scopeKey="activity">
            <View testID="activity-pane">
              <PrivacyToggleButton testID="activity-toggle" />
              <MoneyText testID="activity-amount" amount={73519.64} currencyCode="USD" />
            </View>
          </PrivacyScopeProvider>
        </PrimaryPrivacyScopeStoreProvider>,
      );

      try {
        await explore(
          (pick, step) => {
            if (step === 0) return { kind: 'setGlobal' as const, value: true };
            if (step === 1) return { kind: 'toggleAccounts' as const };
            if (step === 2) return { kind: 'setGlobal' as const, value: false };
            return {
              kind: pick(['setGlobal', 'toggleAccounts', 'toggleActivity'] as const),
              value: pick([true, false]),
            };
          },
          ({ kind, value }) => {
            if (kind === 'setGlobal') {
              act(() => {
                preferences.privacy.setIsPrivacyMode(value);
              });
              globalPrivacy = value;
            } else if (kind === 'toggleAccounts') {
              fireEvent.press(ui.getByTestId('accounts-toggle'));
              accountsOverride = !(accountsOverride ?? globalPrivacy);
            } else {
              fireEvent.press(ui.getByTestId('activity-toggle'));
              activityOverride = !(activityOverride ?? globalPrivacy);
            }

            const accountsMasked = accountsOverride ?? globalPrivacy;
            const activityMasked = activityOverride ?? globalPrivacy;

            const accountsText = collectText(ui.getByTestId('accounts-amount'));
            const activityText = collectText(ui.getByTestId('activity-amount'));

            if (accountsMasked) {
              expect(accountsText).not.toMatch(/48|192|37/);
            } else {
              expect(accountsText).toMatch(/48.*192/);
            }

            if (activityMasked) {
              expect(activityText).not.toMatch(/73|519|64/);
            } else {
              expect(activityText).toMatch(/73.*519/);
            }
          },
        );
      } finally {
        ui.unmount();
        act(() => {
          preferences.privacy.setIsPrivacyMode(false);
        });
      }
    });
  }, 60000);
});
