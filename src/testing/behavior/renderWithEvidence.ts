import { render, type RenderOptions } from '@testing-library/react-native';
import { relative, sep } from 'node:path';
import type { ReactElement } from 'react';
import registry from '../../../scripts/behavior/criteria.json';
import { recordEvidence } from './evidence';

const mountedSuites = new Set(
  registry
    .filter(group => group.evidence === 'screen' || group.controls.length)
    .map(group => group.suite),
);

// Read the committed renderer tree, including nested controls and fragment children.
export function renderWithEvidence(ui: ReactElement, options?: RenderOptions) {
  const result = render(ui, options);
  if (!process.env.BEHAVIOR_RUN_DIR) return result;
  const suite = relative(process.cwd(), expect.getState().testPath ?? '')
    .split(sep)
    .join('/');
  if (!mountedSuites.has(suite)) return result;
  const seen = new Set<string>();
  function inspect() {
    for (const node of result.UNSAFE_root.findAll(n => typeof n.type !== 'string')) {
      const type = node.type as { displayName?: string; name?: string };
      const component = type.displayName ?? type.name;
      if (!component || seen.has(component)) continue;
      seen.add(component);
      recordEvidence({ kind: 'mount', component });
    }
  }
  inspect();
  const rerender = result.rerender;
  result.rerender = next => {
    rerender(next);
    inspect();
  };
  return result;
}
