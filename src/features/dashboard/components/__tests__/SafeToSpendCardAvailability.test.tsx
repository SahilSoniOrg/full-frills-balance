import { AppConfig } from '@/src/constants';
import { SafeToSpendCard } from '@/src/features/dashboard/components/SafeToSpendCard';
import type { SafeToSpendViewModel } from '@/src/features/dashboard/types/SafeToSpendViewModel';
import { fireEvent, render, screen } from '@/src/testing/render';
import dayjs from 'dayjs';

jest.mock('@/src/contexts/WorkplaceContext', () => ({
  useWorkplace: () => ({ workplaceId: 'test-workplace' }),
}));
jest.mock('@/src/components/shared/moneyFormat', () => ({
  useMoneyFormat: () => () => 'USD 0.00',
  useStsMoneyFormat: () => (amount: number, currency: string) => `${currency} ${amount}`,
}));

const viewModel = {
  safeToSpend: 150,
  shortfall: 0,
  committedTotal: 50,
  effectiveTotal: 200,
  committedLiabilities: 0,
  currencyCode: 'USD',
  isOverCommitted: false,
  isPositiveSafeToSpend: true,
  isLoading: false,
  hasUnvaluedEntries: false,
  safeToSpendDays: 30,
} as SafeToSpendViewModel;

const projection = { history: [], projection: [], safeDaysCount: null, safeToSpend: 150 };
const populatedProjection = {
  ...projection,
  projection: [
    { timestamp: Date.UTC(2026, 9, 2), value: 200, details: [], isProjected: true },
    { timestamp: Date.UTC(2026, 9, 3), value: 150, details: [], isProjected: true },
  ],
};

describe('SafeToSpendCard availability', () => {
  it('hides zero-valued financial output when projection is unavailable', () => {
    render(
      <SafeToSpendCard
        projection={{ history: [], projection: [], safeDaysCount: null, safeToSpend: 0 }}
        viewModel={{ ...viewModel, safeToSpend: 0, effectiveTotal: 0, quality: 'unavailable' }}
        onInfoPress={() => undefined}
        onLegendPress={() => undefined}
      />,
    );
    expect(
      screen.getByText(AppConfig.strings.dashboard.safeToSpendUi.forecastUnavailable),
    ).toBeTruthy();
    expect(screen.queryByTestId('safe-to-spend-amount')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Forecast details' })).toBeNull();
  });

  it('shows the amount and interactive calculation details immediately', () => {
    const onLegendPress = jest.fn();
    render(
      <SafeToSpendCard
        projection={projection}
        viewModel={viewModel}
        onInfoPress={jest.fn()}
        onLegendPress={onLegendPress}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Forecast details' })).toBeNull();
    expect(screen.getByTestId('safe-to-spend-amount')).toBeTruthy();
    expect(screen.getByText('After commitments over 30 days')).toBeTruthy();
    expect(screen.getByTestId('safe-to-spend-breakdown-metrics')).toBeTruthy();
    fireEvent.press(screen.getByText('Reserved:'));
    expect(onLegendPress).toHaveBeenCalledWith('committed');
  });

  it('keeps the breakdown and opens info when the forecast needs explaining', () => {
    const onInfoPress = jest.fn();
    render(
      <SafeToSpendCard
        projection={projection}
        viewModel={{
          ...viewModel,
          quality: 'stale',
          staleReason: 'saved',
          hasUnvaluedEntries: true,
          asOf: Date.UTC(2026, 9, 2),
          latestActiveJournalAt: dayjs().startOf('day').subtract(5, 'day').valueOf(),
        }}
        detailsReady={false}
        onInfoPress={onInfoPress}
        onLegendPress={jest.fn()}
      />,
    );
    expect(
      screen.queryByText(AppConfig.strings.dashboard.safeToSpendConstraint.staleNote),
    ).toBeNull();
    expect(screen.queryByText(AppConfig.strings.dashboard.lowConfidenceWarning(5))).toBeNull();
    expect(screen.queryByText(/Based on/)).toBeNull();
    expect(
      screen.queryByRole('button', {
        name: /Some amounts could not be included/,
      }),
    ).toBeNull();
    expect(screen.getByTestId('safe-to-spend-breakdown-metrics')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Open safe-to-spend calculation info' }));
    expect(onInfoPress).toHaveBeenCalled();
  });

  it('leaves the card quiet when the newest transaction is at least three days old', () => {
    render(
      <SafeToSpendCard
        projection={projection}
        viewModel={{
          ...viewModel,
          latestActiveJournalAt: dayjs().startOf('day').subtract(5, 'day').valueOf(),
        }}
        onInfoPress={jest.fn()}
        onLegendPress={jest.fn()}
      />,
    );
    expect(screen.queryByText(AppConfig.strings.dashboard.lowConfidenceWarning(5))).toBeNull();
    expect(screen.queryByTestId('safe-to-spend-low-confidence')).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Open safe-to-spend calculation info' }),
    ).toBeTruthy();
  });

  it('keeps confidence when the newest transaction is under three days old', () => {
    render(
      <SafeToSpendCard
        projection={projection}
        viewModel={{
          ...viewModel,
          latestActiveJournalAt: dayjs().startOf('day').subtract(2, 'day').valueOf(),
        }}
        onInfoPress={jest.fn()}
        onLegendPress={jest.fn()}
      />,
    );
    expect(screen.queryByTestId('safe-to-spend-low-confidence')).toBeNull();
  });

  it('keeps a failed refresh off the card and leaves info open', () => {
    const onInfoPress = jest.fn();
    render(
      <SafeToSpendCard
        projection={projection}
        viewModel={{ ...viewModel, quality: 'stale', staleReason: 'failed' }}
        detailsReady={false}
        onInfoPress={onInfoPress}
        onLegendPress={jest.fn()}
      />,
    );
    expect(screen.queryByText(AppConfig.strings.dashboard.safeToSpendUi.forecastStale)).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'Open safe-to-spend calculation info' }));
    expect(onInfoPress).toHaveBeenCalled();
  });

  it('shows the projection and breakdown together without a disclosure', () => {
    render(
      <SafeToSpendCard
        projection={populatedProjection}
        viewModel={viewModel}
        onInfoPress={jest.fn()}
        onLegendPress={jest.fn()}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Forecast details' })).toBeNull();
    expect(
      screen.getAllByText(AppConfig.strings.dashboard.safeToSpendUi.cashBalanceChart(30)),
    ).toHaveLength(1);
    expect(screen.getByTestId('safe-to-spend-breakdown-metrics')).toBeTruthy();
  });

  it('hides the graph when forecast data is unavailable', () => {
    render(
      <SafeToSpendCard
        projection={populatedProjection}
        viewModel={{ ...viewModel, quality: 'unavailable' }}
        onInfoPress={jest.fn()}
        onLegendPress={jest.fn()}
      />,
    );
    expect(
      screen.queryByText(AppConfig.strings.dashboard.safeToSpendUi.cashBalanceChart(30)),
    ).toBeNull();
  });

  it('respects the saved chart preference while keeping the breakdown visible', () => {
    render(
      <SafeToSpendCard
        showChart={false}
        projection={populatedProjection}
        viewModel={viewModel}
        onInfoPress={jest.fn()}
        onLegendPress={jest.fn()}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Forecast details' })).toBeNull();
    expect(screen.getByTestId('safe-to-spend-breakdown-metrics')).toBeTruthy();
    expect(
      screen.queryByText(AppConfig.strings.dashboard.safeToSpendUi.cashBalanceChart(30)),
    ).toBeNull();
  });
});
