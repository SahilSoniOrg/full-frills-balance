import { Observable } from 'rxjs';
import { usePrivacyPrefs } from '@/src/hooks/usePrivacyPrefs';
import { preferences } from '@/src/services/preferences';
import { act, renderHook } from '@testing-library/react-native';
import { withLeakGuard } from './leakGuard';
import { explore } from './explore';

it('releases privacy subscriptions across remounts without stale updates or render loops', async () => {
  const prefs = preferences.privacy;
  const original = prefs.isPrivacyMode;
  prefs.setIsPrivacyMode(false);
  const source = prefs.observePrivacyMode();
  try {
    await withLeakGuard(
      async guard => {
        let active = 0;
        const spy = jest.spyOn(prefs, 'observePrivacyMode').mockImplementation(
          () =>
            new Observable<boolean>(subscriber => {
              active++;
              const close = guard.trackSubscription(source.subscribe(v => subscriber.next(v)));
              return () => {
                active--;
                close();
              };
            }),
        );
        try {
          await explore(
            pick => ({ kind: 'remount', value: pick([true, false]) }),
            ({ value }) => {
              let renders = 0;
              const ui = renderHook(() => {
                renders++;
                return usePrivacyPrefs();
              });
              try {
                act(() => prefs.setIsPrivacyMode(value));
                expect(ui.result.current.isPrivacyMode).toBe(value);
                expect(active).toBe(1);
                expect(renders).toBeLessThanOrEqual(4);
              } finally {
                ui.unmount();
              }
              const before = renders;
              act(() => prefs.setIsPrivacyMode(!value));
              expect(active).toBe(0);
              expect(renders).toBe(before);
            },
          );
        } finally {
          spy.mockRestore();
        }
      },
      { checkStorageKeys: true },
    );
  } finally {
    prefs.setIsPrivacyMode(original);
  }
});
