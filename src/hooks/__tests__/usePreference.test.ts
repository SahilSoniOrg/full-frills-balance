import { usePreference } from '@/src/hooks/usePreference';
import { preferences } from '@/src/services/preferences';
import { renderHook } from '@testing-library/react-native';

describe('usePreference', () => {
  it('does not resubscribe to preferences on re-renders for the same key', () => {
    const observeSpy = jest.spyOn(preferences, 'observe');

    const { rerender, unmount } = renderHook(
      ({ keyName }: { keyName: 'themeId' | 'fontId' }) => usePreference(keyName),
      { initialProps: { keyName: 'themeId' } },
    );

    expect(observeSpy).toHaveBeenCalledTimes(1);

    rerender({ keyName: 'themeId' });
    rerender({ keyName: 'themeId' });
    expect(observeSpy).toHaveBeenCalledTimes(1);

    rerender({ keyName: 'fontId' });
    expect(observeSpy).toHaveBeenCalledTimes(2);

    unmount();
    observeSpy.mockRestore();
  });
});
