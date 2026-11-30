import { ChartInteractionProvider } from '@/src/components/charts/ChartInteractionProvider';
import { ThemeIds, ThemeSchemes } from '@/src/constants/design-tokens';
import { ThemeOverride } from '@/src/contexts/UIContext';
import { render, screen } from '@/src/testing/render';
import { StyleSheet } from 'react-native';
import { ReportsV2TrendCard } from '../ReportsV2TrendCard';

jest.mock('@/src/hooks/use-reduced-motion', () => ({ useReducedMotion: () => true }));

describe('ReportsV2TrendCard', () => {
  it('uses distinct categorical colors across multi-series trends even when primary equals equity', () => {
    const theme = ThemeSchemes[ThemeIds.GOLD_OBSIDIAN].light;
    expect(theme.primary).toBe(theme.equity);

    render(
      <ChartInteractionProvider>
        <ThemeOverride mode="light" themeId={ThemeIds.GOLD_OBSIDIAN}>
          <ReportsV2TrendCard
            sectionId="cashflow"
            visualization={{
              kind: 'STACKED_BAR',
              series: [
                {
                  id: 's1',
                  label: 'Series 1',
                  points: [
                    {
                      date: Date.UTC(2026, 0, 1),
                      value: { kind: 'MONEY', amount: 100, currencyCode: 'INR' },
                    },
                  ],
                },
                {
                  id: 's2',
                  label: 'Series 2',
                  points: [
                    {
                      date: Date.UTC(2026, 0, 1),
                      value: { kind: 'MONEY', amount: 200, currencyCode: 'INR' },
                    },
                  ],
                },
                {
                  id: 's3',
                  label: 'Series 3',
                  points: [
                    {
                      date: Date.UTC(2026, 0, 1),
                      value: { kind: 'MONEY', amount: 300, currencyCode: 'INR' },
                    },
                  ],
                },
              ],
            }}
            context={{
              periodLabel: 'This month',
              accountScopeLabel: 'All accounts',
              basisLabel: 'Actual',
              comparisonLabel: 'None',
              archivedAccountsLabel: 'Active only',
              currencyCode: 'INR',
            }}
            dataNotes={[]}
          />
        </ThemeOverride>
      </ChartInteractionProvider>,
    );

    const dots = screen.getAllByText('●');
    const dotColors = dots.map(dot => StyleSheet.flatten(dot.props.style).color);
    expect(new Set(dotColors).size).toBe(3);
  });
});
