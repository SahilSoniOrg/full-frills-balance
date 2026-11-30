import { ToastContainer } from '@/src/components/overlays/Toast';
import { getElevationStyle, ThemeIds, ThemeSchemes } from '@/src/constants/design-tokens';
import { ThemeOverride } from '@/src/contexts/UIContext';
import { useToastListener } from '@/src/hooks/useToastListener';
import { render, screen } from '@/src/testing/render';
import { StyleSheet } from 'react-native';

jest.mock('@/src/hooks/useToastListener', () => ({
  useToastListener: jest.fn(),
}));
jest.mock('@/src/hooks/use-reduced-motion', () => ({
  useReducedMotion: () => true,
}));

describe('ToastContainer', () => {
  it.each([
    ['success', 'successLight', 'onSuccessLight'],
    ['error', 'errorLight', 'onErrorLight'],
    ['warning', 'warningLight', 'onWarningLight'],
    ['info', 'primaryLight', 'onPrimaryLight'],
  ] as const)('uses %s and %s tokens for %s toasts', (type, backgroundKey, inkKey) => {
    const theme = ThemeSchemes[ThemeIds.IVY].dark;
    jest.mocked(useToastListener).mockReturnValue({
      toasts: [
        {
          id: `toast-${type}`,
          message: `${type} message`,
          type,
          duration: 3000,
          dismissible: false,
          dismiss: jest.fn(),
        },
      ],
    });

    render(
      <ThemeOverride mode="dark" themeId={ThemeIds.IVY}>
        <ToastContainer />
      </ThemeOverride>,
    );

    const toast = screen.getByTestId('app-toast');
    const toastCard = toast.findAll(
      node =>
        typeof node.type === 'string' && StyleSheet.flatten(node.props.style)?.backgroundColor,
    )[0];

    const flattenedCard = StyleSheet.flatten(toastCard.props.style);
    expect(flattenedCard.backgroundColor).toBe(theme[backgroundKey]);
    expect(flattenedCard).toMatchObject(getElevationStyle(theme, 'md'));
    expect(screen.getByText(`${type} message`)).toHaveStyle({ color: theme[inkKey] });
  });
});
