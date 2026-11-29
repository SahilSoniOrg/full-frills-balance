import { Platform, type ViewProps } from 'react-native';

export type CoveredInteractionProps = Pick<
  ViewProps,
  'pointerEvents' | 'accessibilityElementsHidden' | 'importantForAccessibility' | 'aria-hidden'
> & { inert?: true };

/** Interaction and accessibility props for chrome covered by an active overlay. */
export const coveredInteractionProps = Platform.select<
  (covered: boolean) => CoveredInteractionProps
>({
  web: covered => ({ inert: covered ? true : undefined }),
  default: covered => ({
    pointerEvents: covered ? 'none' : 'auto',
    accessibilityElementsHidden: covered,
    importantForAccessibility: covered ? 'no-hide-descendants' : 'auto',
    'aria-hidden': covered,
  }),
});
