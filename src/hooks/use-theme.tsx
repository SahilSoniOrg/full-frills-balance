import {
  ResolvedThemeContext,
  useResolveThemeValue,
  type ResolvedThemeValue,
} from '@/src/contexts/ThemeContext';
import { useContext } from 'react';

export type { ResolvedThemeValue };

export function useTheme(): ResolvedThemeValue {
  const resolved = useContext(ResolvedThemeContext);
  if (resolved !== null) {
    return resolved;
  }
  // Safe fallback when called outside ResolvedThemeProvider (e.g. isolated unit tests).
  // Context presence at a given tree mount position never changes across renders.
  // eslint-disable-next-line react-hooks/rules-of-hooks
  return useResolveThemeValue();
}
